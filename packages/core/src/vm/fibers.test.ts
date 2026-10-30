import type { IRHandler, IRNode } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import type { CommandDefinition, MountContext, Signal } from '../plugin/types'
import type { SaveData } from './save'
import type { VmOptions, VmSnapshot } from './state'
import { end, lit, loadVm, node, options, program, set } from './test-support'
import { Vm } from './vm'

function h(id: string, body: IRNode[] = [], interrupt = false): IRHandler {
  return {
    id,
    event: 'fire',
    args: [],
    body,
    src: end.src,
    ...(interrupt ? { mods: [{ name: 'interrupt' }] } : {}),
  }
}
function background(id: string, body: IRNode[] = [], interrupt = false): IRNode {
  return node(id, 'p.bg', {}, { handlers: [h(`${id}-h`, body, interrupt)] })
}
function instance(vm: Vm, id: string): string {
  const found = vm.state.fibers
    .flatMap((f) => f.frames.flatMap((fr) => fr.path))
    .find((a) => a.node === id && a.instance)
  expect(found?.instance).toBeDefined()
  return found?.instance as string
}
function fire(vm: Vm, id: string): void {
  vm.input({ kind: 'event', target: instance(vm, id), name: 'fire', args: [] })
  vm.advance(0)
}
function advance(vm: Vm): void {
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
}
function top(vm: Vm): string | undefined {
  return vm.state.fibers
    .find((f) => f.id === vm.state.foreground.at(-1))
    ?.frames.at(-1)
    ?.path.at(-1)?.node
}
const say: CommandDefinition = { foreground: true, run: (c) => c.park(null), wake: (c) => c.done() }
const bg: CommandDefinition = {
  events: { fire: {} },
  run: (c) => c.detach({ saved: true }),
  wake: (c) => c.park({ saved: true }),
}

it('detach 发起方继续、as 为 null，惰性祖先不保留实例与循环，后台挂载及恢复不重跑 run', () => {
  let runs = 0
  let mounts = 0
  const opts = options(
    program(
      [
        node(
          'outer',
          'p.outer',
          {},
          {
            body: [
              node('bg', 'p.bg', {}, { result: 'result' }),
              set('result', 'value', { var: 'result', scope: 'local' }),
              node('say', 'p.say'),
            ],
          },
        ),
        end,
      ],
      { value: 9 },
    ),
    {
      'p.outer': { run: (c) => c.enterBody() },
      'p.bg': {
        run(c) {
          runs++
          return c.detach({ data: 1 }, { wakeAfter: 5 })
        },
        mount() {
          mounts++
        },
        wake: (c) => c.done(),
      },
      'p.say': say,
    },
  )
  const vm = Vm.start(opts)
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.state.vars.value).toBeNull()
  const detached = vm.state.fibers.find((f) => f.kind === 'background')
  expect(detached?.frames[0]?.path[0]).toEqual({
    node: 'outer',
    sig: 'outer',
    wait: { kind: 'child', slot: { body: true } },
  })
  expect(vm.state.timers[0]?.fiber).toBe(detached?.id)
  const restored = loadVm(opts, JSON.parse(JSON.stringify(vm.save())))
  expect(runs).toBe(1)
  expect(mounts).toBe(2)
  restored.advance(5)
  expect(restored.state.fibers.map((f) => f.kind)).toEqual(['main'])
  expect(top(restored)).toBe('say')
})

it('detach 发起方仍执行 D105 动效等待，后台不接收普通输入', () => {
  const signals: string[] = []
  const vm = Vm.start(
    options(program([node('bg', 'p.bg', {}, { result: 'r' }), node('say', 'p.say'), end]), {
      'p.bg': {
        waits: true,
        run(c) {
          c.effect({}, { duration: 5 })
          return c.detach(null)
        },
        wake(c, d, s) {
          signals.push(s.kind)
          return c.park(d)
        },
      },
      'p.say': say,
    }),
  )
  expect(top(vm)).toBe('bg')
  expect(vm.state.fibers.find((f) => f.kind === 'main')?.frames[0]?.locals.r).toBeNull()
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(signals).toEqual([])
  vm.advance(5)
  expect(top(vm)).toBe('say')
})

it.each(['wake-detach', 'background-body', 'background-item', 'background-detach'] as const)(
  'detach 的非法返回回滚并报 HS6037：%s',
  (mode) => {
    const vm = Vm.start(
      options(
        program([
          node(
            'bg',
            'p.bg',
            {},
            { body: [], items: [{ id: 'item', label: lit('x'), body: [], src: end.src }] },
          ),
          node('say', 'p.say'),
          end,
        ]),
        {
          'p.say': say,
          'p.bg': {
            run: (c) =>
              mode === 'wake-detach'
                ? c.park(null, { wakeAfter: 1 })
                : c.detach(null, { wakeAfter: 1 }),
            wake(c) {
              return mode === 'background-body'
                ? c.enterBody()
                : mode === 'background-item'
                  ? c.enterItem('item')
                  : c.detach(null)
            },
          },
        },
      ),
    )
    vm.advance(1)
    expect(vm.diagnostic?.code).toBe('HS6037')
    expect(vm.state.timers).toHaveLength(1)
  },
)

it('后台事件等主线下一条前台指令才运行，持锁输入交给处理器，结束同一步 handled 后锁回主线', () => {
  const signals: Signal[] = []
  const vm = Vm.start(
    options(
      program(
        [
          background('bg', [set('change', 'n', { lit: 1 }), node('handler-say', 'p.say')]),
          node('first', 'p.say'),
          node('next', 'p.say'),
          end,
        ],
        { n: 0 },
      ),
      {
        'p.say': say,
        'p.bg': {
          ...bg,
          wake(c, d, s) {
            signals.push(s)
            expect(d).toEqual({ saved: true })
            return c.park(d)
          },
        },
      },
    ),
  )
  fire(vm, 'bg')
  expect(vm.state.vars.n).toBe(0)
  expect(top(vm)).toBe('first')
  expect(vm.state.foreground).toHaveLength(1)
  advance(vm)
  expect(vm.state.vars.n).toBe(1)
  expect(top(vm)).toBe('handler-say')
  expect(vm.state.foreground).toHaveLength(2)
  const handler = vm.state.fibers.find((f) => f.kind === 'handler')
  expect(handler?.frames[0]?.path[0]).toEqual({
    node: 'bg',
    sig: 'bg',
    wait: { kind: 'child', slot: { handler: 'bg-h' } },
  })
  expect(handler?.handler?.event).toEqual({ target: instance(vm, 'bg'), name: 'fire', args: [] })
  advance(vm)
  expect(top(vm)).toBe('next')
  expect(vm.state.foreground).toHaveLength(1)
  expect(signals).toEqual([{ kind: 'handled', event: 'fire', args: [], handler: 'bg-h' }])
})

it('多个后台事件按原队列顺序依次取得锁，if 为假的前台指令之前仍交接', () => {
  const vm = Vm.start(
    options(
      program([
        background('a', [node('a-say', 'p.say')]),
        background('b', [node('b-say', 'p.say')]),
        node('first', 'p.say'),
        node('skip', 'p.say', {}, { mods: [{ name: 'if', arg: { lit: false } }] }),
        node('last', 'p.say'),
        end,
      ]),
      { 'p.bg': bg, 'p.say': say },
    ),
  )
  fire(vm, 'b')
  fire(vm, 'a')
  advance(vm)
  expect(top(vm)).toBe('b-say')
  advance(vm)
  expect(top(vm)).toBe('a-say')
  advance(vm)
  expect(top(vm)).toBe('last')
})

it('yieldable 停靠是交接点，让出期间发给它的事件推迟直到归还锁', () => {
  const seen: string[] = []
  const vm = Vm.start(
    options(
      program(
        [
          background('bg', [node('handler-say', 'p.say')]),
          node('yield', 'p.yield', {}, { handlers: [h('yield-h', [set('n', 'n', { lit: 1 })])] }),
          end,
        ],
        { n: 0 },
      ),
      {
        'p.bg': bg,
        'p.say': say,
        'p.yield': {
          yieldable: true,
          run: (c) => c.park(null),
          wake(c, d, s) {
            seen.push(s.kind)
            return c.park(d)
          },
        },
      },
    ),
  )
  fire(vm, 'bg')
  expect(top(vm)).toBe('handler-say')
  fire(vm, 'yield')
  expect(vm.state.vars.n).toBe(0)
  expect(vm.state.queue).toHaveLength(1)
  advance(vm)
  expect(vm.state.vars.n).toBe(1)
  expect(seen).toEqual(['handled'])
  expect(top(vm)).toBe('yield')
})

it('interrupt 取消当前台词，结束后重新 run、重新分配实例并重新求值随机参数', () => {
  const runs: unknown[] = []
  const cancelled: string[] = []
  const vm = Vm.start(
    options(
      program([
        background('bg', [node('handler-say', 'p.say')], true),
        node('main-say', 'p.main', {
          roll: { expr: { call: 'randint', args: [{ lit: 1 }, { lit: 100000 }] } },
        }),
        end,
      ]),
      {
        'p.bg': bg,
        'p.say': say,
        'p.main': {
          ...say,
          run(c) {
            runs.push(c.args.roll)
            return c.park(null)
          },
          cancel(_c, _d, r) {
            cancelled.push(r)
          },
        },
      },
    ),
  )
  const first = instance(vm, 'main-say')
  fire(vm, 'bg')
  expect(cancelled).toEqual(['interrupt'])
  expect(top(vm)).toBe('handler-say')
  advance(vm)
  expect(instance(vm, 'main-say')).not.toBe(first)
  expect(vm.state.rng.counter).toBe(2)
  expect(runs).toHaveLength(2)
  expect(runs[0]).not.toEqual(runs[1])
})

it.each(['pending', 'delay', 'nonforeground'] as const)(
  'interrupt 在 %s 不取消任何实例',
  (mode) => {
    let cancels = 0
    const bgDef: CommandDefinition = {
      ...bg,
      run(c) {
        if (mode === 'pending') c.emit('fire')
        return c.detach(null)
      },
    }
    const vm = Vm.start(
      options(
        program([
          background('bg', [node('handler-say', 'p.say')], true),
          mode === 'delay'
            ? node('main', 'core.wait', { duration: lit(10) })
            : node('main', 'p.main'),
          end,
        ]),
        {
          'p.bg': bgDef,
          'p.say': say,
          'p.main': {
            ...say,
            foreground: mode !== 'nonforeground',
            cancel() {
              cancels++
            },
          },
        },
      ),
    )
    if (mode !== 'pending') fire(vm, 'bg')
    expect(top(vm)).toBe('handler-say')
    expect(cancels).toBe(0)
    advance(vm)
    expect(top(vm)).toBe('main')
  },
)

it('interrupt 可以打断处理器执行流，主线计时器推迟到重新持锁', () => {
  const trace: string[] = []
  const vm = Vm.start(
    options(
      program([
        background('a', [node('a-say', 'p.say')], true),
        background('b', [node('b-say', 'p.say')], true),
        node('main', 'p.timer'),
        end,
      ]),
      {
        'p.bg': bg,
        'p.say': {
          ...say,
          cancel(_c, _d, r) {
            trace.push(r)
          },
        },
        'p.timer': {
          run: (c) => c.park(null, { wakeAfter: 5 }),
          wake(c, d, s) {
            trace.push(s.kind)
            return c.park(d)
          },
        },
      },
    ),
  )
  fire(vm, 'a')
  fire(vm, 'b')
  expect(vm.state.foreground).toHaveLength(3)
  expect(trace).toEqual(['interrupt'])
  vm.advance(10)
  expect(trace).toEqual(['interrupt'])
  expect(vm.state.timers).toHaveLength(1)
  advance(vm)
  expect(top(vm)).toBe('a-say')
  advance(vm)
  expect(top(vm)).toBe('main')
  expect(trace).toEqual(['interrupt', 'timer'])
  expect(vm.state.timers).toEqual([])
})

it('两个 detach 的同刻计时器按注册顺序，回调中新计时排在下一批', () => {
  const trace: string[] = []
  const vm = Vm.start(
    options(
      program([
        node('a', 'p.bg', { name: lit('a') }),
        node('b', 'p.bg', { name: lit('b') }),
        node('main', 'p.say'),
        end,
      ]),
      {
        'p.say': say,
        'p.bg': {
          run: (c) => c.detach(0, { wakeAfter: 5 }),
          wake(c, d) {
            trace.push(`${c.args.name}:${d}`)
            return d === 0 ? c.park(1, { wakeAfter: 0 }) : c.done()
          },
        },
      },
    ),
  )
  vm.advance(5)
  expect(trace).toEqual(['a:0', 'b:0', 'a:1', 'b:1'])
  expect(vm.state.fibers).toHaveLength(1)
})

it('后台处理器底层跳转取消叠放处理器，在主线当前调用帧跳转并正确返回', () => {
  const trace: string[] = []
  const vm = Vm.start(
    options(
      program(
        [
          background('a', [node('a-say', 'p.say')], true),
          background(
            'b',
            [node('b-say', 'p.say'), node('jump', 'core.jump', { target: lit('dest') })],
            true,
          ),
          node('call', 'core.call', { target: lit('sub') }),
          set('returned', 'returned', { lit: true }),
          end,
        ],
        { returned: false },
        {
          sub: { name: 'sub', params: [], body: [node('main-say', 'p.say')], src: end.src },
          dest: { name: 'dest', params: [], body: [node('dest-say', 'p.say')], src: end.src },
        },
      ),
      {
        'p.bg': {
          ...bg,
          wake(c, d) {
            trace.push('bad-wake')
            return c.park(d)
          },
        },
        'p.say': {
          ...say,
          cancel(_c, _d, r) {
            trace.push(r)
          },
        },
      },
    ),
  )
  fire(vm, 'a')
  fire(vm, 'b')
  expect(vm.state.foreground).toHaveLength(3)
  advance(vm)
  expect(top(vm)).toBe('dest-say')
  expect(vm.state.foreground).toHaveLength(1)
  expect(vm.state.fibers.filter((f) => f.kind === 'handler')).toEqual([])
  expect(vm.state.fibers.find((f) => f.kind === 'main')?.frames.map((f) => f.label)).toEqual([
    'start',
    'dest',
  ])
  expect(trace).toEqual(['interrupt', 'interrupt']) // Both cancelled foreground activations were already pending at the jump.
  advance(vm)
  expect(vm.status).toBe('ended')
  expect(vm.state.vars.returned).toBe(true)
})

it('后台处理器内 call 帧中的跳转正常返回，不跳转主线', () => {
  const vm = Vm.start(
    options(
      program(
        [
          background(
            'bg',
            [node('call', 'core.call', { target: lit('sub') }), node('after-call', 'p.say')],
            true,
          ),
          node('main', 'p.say'),
          end,
        ],
        {},
        {
          sub: {
            name: 'sub',
            params: [],
            body: [node('jump', 'core.jump', { target: lit('dest') })],
            src: end.src,
          },
          dest: { name: 'dest', params: [], body: [node('sub-say', 'p.say')], src: end.src },
        },
      ),
      { 'p.bg': bg, 'p.say': say },
    ),
  )
  fire(vm, 'bg')
  expect(top(vm)).toBe('sub-say')
  advance(vm)
  expect(top(vm)).toBe('after-call')
  expect(vm.state.foreground).toHaveLength(2)
  advance(vm)
  expect(top(vm)).toBe('main')
})

it('resolve 到惰性目标时结束后台目标与处理器，不唤醒目标', () => {
  const trace: string[] = []
  const vm = Vm.start(
    options(
      program([
        background('bg', [node('resolve', 'core.resolve', { value: lit(7) })], true),
        node('main', 'p.say'),
        end,
      ]),
      {
        'p.bg': {
          ...bg,
          wake(c) {
            trace.push('bad')
            return c.done()
          },
          unmount() {
            trace.push('unmount')
          },
        },
        'p.say': say,
      },
    ),
  )
  fire(vm, 'bg')
  expect(vm.diagnostic).toBeUndefined()
  expect(trace).toEqual(['unmount'])
  expect(vm.state.fibers.map((f) => f.kind)).toEqual(['main'])
  expect(top(vm)).toBe('main')
})

it.each(['break', 'continue'] as const)('后台处理器 %s 越过惰性目标报 HS6038', (control) => {
  const vm = Vm.start(
    options(
      program([
        node(
          'for',
          'core.for',
          { variable: lit('i'), iterable: lit([1]) },
          { body: [background('bg', [node('control', `core.${control}`)], true)] },
        ),
        node('main', 'p.say'),
        end,
      ]),
      { 'p.bg': bg, 'p.say': say },
    ),
  )
  fire(vm, 'bg')
  expect(vm.diagnostic?.code).toBe('HS6038')
})

it.each(['end', 'reset'] as const)(
  '%s 取消全部执行流从新到旧、每条从内到外；cancel 中 emit 随清空失效',
  (kind) => {
    const trace: string[] = []
    let stale: MountContext | undefined
    const stop =
      kind === 'end'
        ? end
        : node('reset', 'core.jump', { target: lit('dest') }, { mods: [{ name: 'reset' }] })
    const make = (name: string, detached: boolean): CommandDefinition => ({
      events: { fire: {} },
      run: (c) => (detached ? c.detach(null, { wakeAfter: 100 }) : c.enterBody()),
      cancel(c, _d, r) {
        trace.push(`${name}:${r}`)
        c.emit('fire')
      },
      unmount() {
        trace.push(`unmount:${name}`)
      },
      mount(c) {
        if (name === 'bg2') stale = c
      },
    })
    const vm = Vm.start(
      options(
        program(
          [
            node(
              'outer',
              'p.outer',
              {},
              {
                body: [
                  node('bg1', 'p.bg1'),
                  node('bg2', 'p.bg2'),
                  node('inner', 'p.inner', {}, { body: [node('pause', 'p.say'), stop] }),
                ],
              },
            ),
            end,
          ],
          {},
          { dest: { name: 'dest', params: [], body: [node('dest', 'p.say'), end], src: end.src } },
        ),
        {
          'p.outer': make('outer', false),
          'p.inner': make('inner', false),
          'p.bg1': make('bg1', true),
          'p.bg2': make('bg2', true),
          'p.say': say,
        },
      ),
    )
    const old = stale
    vm.input({ kind: 'go' })
    vm.input({ kind: 'event', target: instance(vm, 'bg1'), name: 'fire', args: [] })
    vm.advance(0)
    expect(vm.diagnostic).toBeUndefined()
    expect(trace).toEqual([
      `bg2:${kind}`,
      `bg1:${kind}`,
      `inner:${kind}`,
      `outer:${kind}`,
      'unmount:bg2',
      'unmount:bg1',
      'unmount:inner',
      'unmount:outer',
    ])
    expect(vm.state.queue).toEqual([])
    expect(vm.state.timers).toEqual([])
    expect(vm.state.foreground).toHaveLength(kind === 'end' ? 0 : 1)
    const snapshot = vm.snapshot()
    expect(() => old?.emit('fire')).toThrow(expect.objectContaining({ code: 'HS6024' }))
    expect(vm.snapshot()).toBe(snapshot)
  },
)

it('后台处理器持锁时每个停靠点 JSON 恢复与全新运行完全一致且不重跑 run', () => {
  let runs = 0
  const opts: VmOptions = options(
    program([
      background('bg', [node('h1', 'p.say'), node('h2', 'p.say')]),
      node('s1', 'p.say'),
      node('s2', 'p.say'),
      end,
    ]),
    {
      'p.bg': bg,
      'p.say': {
        ...say,
        run(c) {
          runs++
          return c.park(null)
        },
      },
    },
  )
  function go(): { final: VmSnapshot; points: SaveData[] } {
    const vm = Vm.start(opts)
    fire(vm, 'bg')
    const points: SaveData[] = []
    while (vm.status === 'running') {
      points.push(JSON.parse(JSON.stringify(vm.save())))
      advance(vm)
    }
    return { final: vm.snapshot(), points }
  }
  const a = go()
  const b = go()
  expect(a).toEqual(b)
  for (const point of a.points) {
    const before = runs
    const resumed = loadVm(opts, point)
    expect(runs).toBe(before)
    while (resumed.status === 'running') advance(resumed)
    expect(resumed.snapshot()).toEqual(a.final)
  }
})

it('cancel 中构造 detach 即使不返回也报 HS6037，并回滚整步', () => {
  const vm = Vm.start(
    options(
      program(
        [
          node(
            'outer',
            'p.outer',
            {},
            { body: [node('say', 'p.say'), node('jump', 'core.jump', { target: lit('dest') })] },
          ),
          end,
        ],
        {},
        { dest: { name: 'dest', params: [], src: end.src, body: [end] } },
      ),
      {
        'p.say': say,
        'p.outer': {
          run: (c) => c.enterBody(),
          cancel(c) {
            c.detach(null)
          },
        },
      },
    ),
  )
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(vm.diagnostic?.code).toBe('HS6037')
  expect(vm.state.fibers).toHaveLength(1)
  expect(top(vm)).toBe('jump')
})
