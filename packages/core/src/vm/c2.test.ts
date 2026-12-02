import type { IRHandler, IRNode, JsonValue } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import type { CommandDefinition, MountContext, Signal } from '../plugin/types'
import type { SaveData } from './save'
import type { JsonObject } from './state'
import {
  compiled,
  end,
  fixture,
  lit,
  loadVm,
  node,
  options,
  program,
  set,
  stubs,
} from './test-support'
import { Vm } from './vm'

function current(vm: Vm) {
  return vm.state.fibers.find((f) => f.id === vm.state.foreground.at(-1))?.frames.at(-1)
}
function advance(vm: Vm): void {
  vm.input({ kind: 'action', name: 'advance' })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
}
function instance(vm: Vm, name: string): string {
  return vm.state.fibers
    .flatMap((f) => f.frames.flatMap((fr) => fr.path))
    .find((a) => a.node === name && a.instance)?.instance as string
}
function fire(vm: Vm, name: string, event = 'fire', args: JsonValue[] = []): void {
  vm.input({ kind: 'event', target: instance(vm, name), name: event, args })
  vm.advance(0)
}
function handler(id: string, body: IRNode[] = [], event = 'fire'): IRHandler {
  return { id, event, args: [], body, src: end.src }
}
const say: CommandDefinition = { foreground: true, run: (c) => c.park(null), wake: (c) => c.done() }

it.each(['click', 'timeout'] as const)(
  'prioritizes a click at the timeout tick and routes a later click to the handler dialogue for %s',
  (path) => {
    const plugin = stubs()
    const ir = compiled(
      '@state\n    chosen = false\n# start\n@choice timeout=0s\n    - 点击\n        $ chosen = true\n        选中了\n    @on timeout\n        超时第一句\n        超时第二句\n@end',
    )
    const vm = Vm.start(options(ir, plugin.commands))
    if (path === 'click') vm.input({ kind: 'choice', index: 0 })
    vm.advance(0)
    expect(vm.diagnostic).toBeUndefined()
    expect(vm.state.vars.chosen).toBe(path === 'click')
    expect(vm.state.timers).toEqual([])
    if (path === 'timeout') {
      const before = vm.snapshot()
      vm.input({ kind: 'choice', index: 0 })
      vm.advance(0)
      expect(vm.state.vars.chosen).toBe(false)
      expect(current(vm)?.path.at(-1)?.node).toBe(
        before.state.fibers[0]?.frames[0]?.path.at(-1)?.node,
      )
      advance(vm)
    }
    advance(vm)
    expect(vm.status).toBe('ended')
  },
)

it.each(['timeout', 'click'] as const)(
  'reaches rain_event and the ending through the six-second walk_home choice in stress fixture 01 for %s',
  (path) => {
    const ir = fixture()
    const plugin = stubs()
    const seen: unknown[] = []
    const base = plugin.commands['vn.say'] as CommandDefinition
    plugin.commands['vn.say'] = {
      ...base,
      mount(c) {
        seen.push(c.args.text)
      },
    }
    const vm = Vm.start(options(ir, plugin.commands))
    const choice = ir.labels.walk_home?.body.find((n) => n.op === 'vn.choice')
    for (let i = 0; i < 100 && current(vm)?.path.at(-1)?.node !== choice?.id; i++) {
      const id = current(vm)?.path.at(-1)?.instance
      advance(vm)
      if (current(vm)?.path.at(-1)?.instance === id) {
        vm.input({ kind: 'choice', index: 0 })
        vm.advance(0)
      }
    }
    expect(current(vm)?.path.at(-1)?.node).toBe(choice?.id)
    const affection = vm.state.vars.affection
    const offset = seen.length
    if (path === 'timeout') {
      vm.advance(6000)
      expect(seen.slice(offset)).toEqual([[{ text: '我还在犹豫，她已经先开口了。' }]])
      expect(vm.state.vars.affection).toBe(affection)
      advance(vm)
      expect(seen.slice(offset)).toEqual([
        [{ text: '我还在犹豫，她已经先开口了。' }],
        [{ text: '没关系，不用急着回答。' }],
      ])
      advance(vm)
      expect(vm.state.vars.affection).toBe(affection)
    } else {
      vm.input({ kind: 'choice', index: 0 })
      vm.advance(0)
      expect(vm.state.vars.affection).toBe(Number(affection) + 1)
      expect(vm.state.timers).toEqual([])
      advance(vm)
    }
    expect(current(vm)?.label).toBe('rain_event')
    for (let i = 0; i < 100 && vm.status === 'running'; i++) {
      const id = current(vm)?.path.at(-1)?.instance
      advance(vm)
      if (current(vm)?.path.at(-1)?.instance === id) {
        vm.input({ kind: 'choice', index: 0 })
        vm.advance(0)
      }
    }
    expect(vm.diagnostic).toBeUndefined()
    expect(vm.status).toBe('ended')
    expect(Object.values(vm.persistent.vars.endings as JsonObject)).toEqual([true])
  },
)

it('cancels inside out on a jump from nested inline handlers, unmounts inside out after commit and returns to the caller', () => {
  const trace: string[] = []
  const blockB = node(
    'B',
    'p.B',
    {},
    { handlers: [handler('hb', [node('jump', 'core.jump', { target: lit('dest') })])] },
  )
  const blockA = node('A', 'p.A', {}, { handlers: [handler('ha', [blockB])] })
  const defs = Object.fromEntries(
    ['A', 'B'].map((name) => [
      `p.${name}`,
      {
        run: (c: import('../plugin/types').CommandContext) => c.park(null),
        cancel(c: import('../plugin/types').CommandContext, _d: unknown, r: string) {
          trace.push(`${name}:${r}`)
          c.update('vars', (v) => {
            v.cancelled = Number(v.cancelled) + 1
          })
        },
        unmount(c: MountContext) {
          trace.push(`unmount:${name}:${c.vars.cancelled}`)
        },
      } as CommandDefinition,
    ]),
  )
  const vm = Vm.start(
    options(
      program(
        [
          node('call', 'core.call', { target: lit('sub') }),
          set('return', 'returned', { lit: true }),
          end,
        ],
        { cancelled: 0, returned: false },
        {
          sub: { name: 'sub', params: [], body: [blockA], src: end.src },
          dest: { name: 'dest', params: [], body: [node('pause', 'p.say')], src: end.src },
        },
      ),
      { ...defs, 'p.say': say },
    ),
  )
  const bottom = vm.snapshot().state.fibers[0]?.frames[0]
  fire(vm, 'A')
  fire(vm, 'B')
  expect(vm.diagnostic).toBeUndefined()
  expect(trace).toEqual(['B:jump', 'A:jump', 'unmount:B:2', 'unmount:A:2'])
  expect(vm.state.fibers[0]?.frames[0]).toEqual(bottom)
  expect(current(vm)?.label).toBe('dest')
  advance(vm)
  expect(vm.status).toBe('ended')
  expect(vm.state.vars.returned).toBe(true)
})

it.each([true, false])(
  'invalidates old mount emits, timers, queued events and background instances on reset with dev=%s',
  (dev) => {
    let captured: MountContext | undefined
    let oldWakes = 0
    const logs: string[] = []
    const vm = Vm.start(
      options(
        program(
          [
            node('bg', 'p.bg'),
            node('pause', 'p.say'),
            node('reset', 'core.jump', { target: lit('dest') }, { mods: [{ name: 'reset' }] }),
            end,
          ],
          {},
          { dest: { name: 'dest', params: [], body: [node('stay', 'p.say'), end], src: end.src } },
        ),
        {
          'p.say': say,
          'p.bg': {
            events: { fire: {} },
            run: (c) => c.detach(null, { wakeAfter: 5 }),
            mount(c) {
              captured = c
            },
            wake(c) {
              oldWakes++
              return c.done()
            },
          },
        },
        { dev, host: { log: (e) => logs.push(e.kind) } },
      ),
    )
    const old = captured
    vm.input({ kind: 'action', name: 'advance' })
    old?.emit('fire')
    vm.advance(0)
    const snapshot = vm.snapshot()
    if (dev) expect(() => old?.emit('fire')).toThrow(expect.objectContaining({ code: 'HS6024' }))
    else old?.emit('fire')
    expect(vm.snapshot()).toBe(snapshot)
    expect(vm.state.epoch).toBe(1)
    expect(vm.state.fibers).toHaveLength(1)
    expect(vm.state.queue).toEqual([])
    expect(vm.state.timers).toEqual([])
    vm.advance(10)
    expect(oldWakes).toBe(0)
    expect(vm.status).toBe('running')
    if (!dev) expect(logs).toContain('stale-context')
  },
)

it('preserves handler and item once marks across block instances and rejects stale UI emits for the new instance', () => {
  const contexts: MountContext[] = []
  const available: unknown[] = []
  const h = { ...handler('once'), mods: [{ name: 'once' }] }
  const vm = Vm.start(
    options(
      program([
        node(
          'for',
          'core.for',
          { variable: lit('i'), iterable: lit([1, 2]) },
          {
            body: [
              node(
                'block',
                'p.block',
                {},
                {
                  handlers: [h],
                  items: [
                    {
                      id: 'item',
                      label: lit('选项'),
                      mods: [{ name: 'once' }],
                      body: [],
                      src: end.src,
                    },
                  ],
                },
              ),
            ],
          },
        ),
        end,
      ]),
      {
        'p.block': {
          events: { fire: {} },
          items: { label: 'text' },
          run(c) {
            available.push([c.handlers[0]?.available, c.items[0]?.spent])
            return c.park(null)
          },
          mount(c) {
            contexts.push(c)
          },
          wake(c, _d, s) {
            return s.kind === 'handled' ? c.enterItem('item') : c.done()
          },
        },
      },
    ),
  )
  const first = instance(vm, 'block')
  contexts[0]?.emit('fire')
  vm.advance(0)
  expect(instance(vm, 'block')).not.toBe(first)
  expect(available).toEqual([
    [true, false],
    [false, true],
  ])
  const snapshot = vm.snapshot()
  expect(() => contexts[0]?.emit('fire')).toThrow(expect.objectContaining({ code: 'HS6024' }))
  expect(vm.snapshot()).toBe(snapshot)
  contexts[1]?.emit('fire')
  vm.advance(0)
  expect(instance(vm, 'block')).not.toBe(first)
  advance(vm)
  expect(vm.status).toBe('ended')
})

it('delivers input, timers and emits in that order at the same tick and defers new emits until the current timers finish', () => {
  const trace: string[] = []
  const vm = Vm.start(
    options(
      program([
        node('bg', 'p.bg'),
        node('block', 'p.block', {}, { handlers: [handler('h')] }),
        end,
      ]),
      {
        'p.bg': {
          run: (c) => c.detach(null, { wakeAfter: 0 }),
          wake(c) {
            trace.push('timer')
            return c.done()
          },
        },
        'p.block': {
          events: { fire: {} },
          run: (c) => c.park(null),
          wake(c, d, s) {
            trace.push(s.kind)
            if (s.kind === 'input') c.emit('fire')
            return c.park(d)
          },
        },
      },
    ),
  )
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(trace).toEqual(['input', 'timer', 'handled'])
})

it('rolls back once marks, timers, variables and the queue without unmounting when delivery cancellation throws', () => {
  let unmounts = 0
  const vm = Vm.start(
    options(
      program(
        [
          node(
            'block',
            'p.block',
            {},
            {
              body: [node('leaf', 'p.leaf')],
              handlers: [{ ...handler('once'), mods: [{ name: 'once' }] }],
            },
          ),
          end,
        ],
        { n: 0 },
      ),
      {
        'p.block': { run: (c) => c.enterBody() },
        'p.leaf': {
          run: (c) => c.park(null, { wakeAfter: 10 }),
          cancel(c) {
            c.update('vars', (v) => {
              v.n = 1
            })
            throw Error('cancel')
          },
          unmount() {
            unmounts++
          },
        },
      },
    ),
  )
  vm.input({ kind: 'event', target: instance(vm, 'block'), name: 'fire', args: [] })
  const before = vm.snapshot()
  vm.advance(0)
  expect(vm.diagnostic?.code).toBe('HS6021')
  expect(vm.snapshot()).toBe(before)
  expect(unmounts).toBe(0)
})

it('resumes the full timeout and background handler flow identically after a JSON round trip at each park without repeating run', () => {
  const plugin = stubs()
  const ir = compiled(
    '@state\n    n = 0\n# start\n@choice timeout=5s\n    - 点击\n        点击路径\n    @on timeout\n        超时一句\n        超时二句\n主线继续\n@end',
  )
  const start = ir.labels.start
  if (!start) throw Error('missing start')
  start.body.unshift(
    node(
      'bg',
      'p.bg',
      {},
      {
        handlers: [
          handler('h', [node('handler', 'vn.say', { text: { text: [{ text: '后台台词' }] } })]),
        ],
      },
    ),
  )
  const signals: Signal[] = []
  const opts = options(ir, {
    ...plugin.commands,
    'p.bg': {
      events: { fire: {} },
      run(c) {
        return c.detach(null, { wakeAfter: 3000 })
      },
      wake(c, d, s) {
        signals.push(s)
        if (s.kind === 'timer') c.emit('fire')
        return c.park(d)
      },
    },
  })
  const vm = Vm.start(opts)
  const steps: ({ advance: number } | { input: { kind: string; [key: string]: JsonValue } })[] = [
    { advance: 5000 },
    ...Array.from({ length: 4 }, () => ({ input: { kind: 'action', name: 'advance' } })),
  ]
  const points: { snapshot: SaveData; offset: number }[] = []
  const step = (v: Vm, action: (typeof steps)[number]): void => {
    if ('advance' in action) v.advance(action.advance)
    else {
      v.input(action.input)
      v.advance(0)
    }
    expect(v.diagnostic).toBeUndefined()
  }
  for (const [offset, action] of steps.entries()) {
    points.push({ snapshot: JSON.parse(JSON.stringify(vm.save())), offset })
    step(vm, action)
  }
  expect(vm.status).toBe('ended')
  expect(signals.some((s) => s.kind === 'handled')).toBe(true)
  for (const point of points) {
    const before = { ...plugin.runs }
    const restored = loadVm(opts, point.snapshot)
    expect(plugin.runs).toEqual(before)
    for (const action of steps.slice(point.offset)) step(restored, action)
    expect(restored.snapshot()).toEqual(vm.snapshot())
  }
})

it('restores a yieldable handoff with input, timers and emits delivered in order before the background handler body', () => {
  const trace: string[] = []
  const opts = options(
    program([
      node('bg', 'p.bg', {}, { handlers: [handler('h', [node('mark', 'p.mark')])] }),
      node('yield', 'p.yield'),
      end,
    ]),
    {
      'p.bg': {
        run: (c) => c.detach(null, { wakeAfter: 0 }),
        wake(c, d, s) {
          if (s.kind === 'timer') trace.push('timer')
          return c.park(d)
        },
      },
      'p.yield': {
        yieldable: true,
        run: (c) => c.park(null),
        wake(c, d) {
          trace.push('input')
          return c.park(d)
        },
      },
      'p.mark': {
        run(c) {
          trace.push('handler')
          return c.done()
        },
      },
    },
  )
  const vm = Vm.start(opts)
  const snapshot: SaveData = JSON.parse(JSON.stringify(vm.save()))
  snapshot.state.queue.push({
    tick: 0,
    seq: ++snapshot.state.seq,
    event: { target: instance(vm, 'bg'), name: 'fire', args: [] },
  })
  snapshot.state.queue.push({ tick: 0, seq: ++snapshot.state.seq, input: { kind: 'go' } })
  const resumed = loadVm(opts, snapshot)
  expect(resumed.diagnostic).toBeUndefined()
  expect(trace).toEqual(['input', 'timer', 'handler'])
})
