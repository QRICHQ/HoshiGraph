import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import type { VmLogEntry } from './state'
import { end, lit, node, options, program, set } from './test-support'
import { Vm } from './vm'

it.each([
  [undefined, true, 10],
  [false, true, 0],
  [true, false, 10],
  [undefined, undefined, 0],
] as const)('wait 标志覆盖 schema，wait=%s waits=%s', (wait, waits, expected) => {
  const commands = {
    'p.fx': {
      waits,
      run(c: import('../plugin/types').CommandContext) {
        c.effect({ name: 'fx' }, { duration: 10 })
        return c.done()
      },
    },
  }
  const vm = Vm.start(
    options(
      program([node('fx', 'p.fx', {}, { wait }), set('after', 'x', { lit: 1 }), end], { x: 0 }),
      commands,
    ),
  )
  expect(vm.state.vars.x).toBe(expected ? 0 : 1)
  if (expected) {
    vm.advance(9)
    expect(vm.state.vars.x).toBe(0)
    vm.advance(1)
  }
  expect(vm.status).toBe('ended')
  expect(vm.state.clock.tick).toBe(expected)
})
it('park 自己决定等待，不受 wait 标志影响', () => {
  const vm = Vm.start(
    options(program([node('p', 'p.cmd', {}, { wait: true }), end]), {
      'p.cmd': {
        run(c) {
          c.effect({}, { duration: 10 })
          return c.park(null)
        },
        wake: (c) => c.park(null),
      },
    }),
  )
  expect(vm.state.timers).toEqual([])
  vm.advance(20)
  expect(vm.status).toBe('running')
  expect(vm.state.fibers[0]?.frames[0]?.path[0]?.wait?.kind).toBe('park')
})
it('wait 时长和不带时长的 effects 屏障', () => {
  const vm = Vm.start(
    options(
      program([
        node('fx', 'p.fx'),
        node('wait', 'core.wait', { duration: lit(3) }),
        node('effects', 'core.wait'),
        end,
      ]),
      {
        'p.fx': {
          run(c) {
            c.effect({}, { duration: 10 })
            return c.done()
          },
        },
      },
    ),
  )
  expect(vm.state.clock.tick).toBe(0)
  vm.advance(3)
  expect(vm.state.fibers[0]?.frames[0]?.path[0]?.node).toBe('effects')
  vm.advance(7)
  expect(vm.status).toBe('ended')
  expect(vm.state.clock.tick).toBe(10)
})
it('parallel 重叠动效并等待块内最长时长，忽略之前更长动效', () => {
  const starts: number[] = []
  const commands: Record<string, CommandDefinition> = {
    'p.fx': {
      waits: true,
      run(c) {
        starts.push(c.now)
        c.effect({}, { duration: Number(c.args.ms) })
        return c.done()
      },
    },
  }
  const vm = Vm.start(
    options(
      program([
        node('before', 'p.fx', { ms: lit(100) }, { wait: false }),
        node(
          'parallel',
          'core.parallel',
          {},
          { body: [node('a', 'p.fx', { ms: lit(10) }), node('b', 'p.fx', { ms: lit(20) })] },
        ),
        end,
      ]),
      commands,
    ),
  )
  expect(starts).toEqual([0, 0, 0])
  vm.advance(19)
  expect(vm.status).toBe('running')
  vm.advance(1)
  expect(vm.status).toBe('ended')
  expect(vm.state.clock.tick).toBe(20)
})
it('parallel 中调用标签的动效也计入最长时长，存读档保留等待', () => {
  const commands: Record<string, CommandDefinition> = {
    'p.fx': {
      waits: true,
      run(c) {
        c.effect({}, { duration: 10 })
        return c.done()
      },
    },
  }
  const ir = program(
    [
      node('p', 'core.parallel', {}, { body: [node('call', 'core.call', { target: lit('sub') })] }),
      end,
    ],
    {},
    { sub: { name: 'sub', params: [], src: end.src, body: [node('fx', 'p.fx')] } },
  )
  const opts = options(ir, commands)
  const vm = Vm.start(opts)
  expect(vm.status).toBe('running')
  const restored = Vm.resume(opts, JSON.parse(JSON.stringify(vm.snapshot())))
  restored.advance(10)
  expect(restored.status).toBe('ended')
})
it('同刻输入先于定时器，已经离开的实例计时事件被记录丢弃', () => {
  const log: VmLogEntry[] = []
  const signals: string[] = []
  const vm = Vm.start(
    options(
      program([node('park', 'p.cmd'), end]),
      {
        'p.cmd': {
          run: (c) => c.park(null, { wakeAfter: 0 }),
          wake(c, _d, signal) {
            signals.push(signal.kind)
            return c.done()
          },
        },
      },
      { host: { log: (e) => log.push(e) } },
    ),
  )
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(signals).toEqual(['input'])
  expect(log.map((e) => e.kind)).toEqual(['dropped-timer'])
  expect(vm.status).toBe('ended')
})
it('同刻计时器按注册顺序处理，新计时追加而不抢先', () => {
  const trace: string[] = []
  const vm = Vm.start(
    options(program([node('park', 'p.cmd'), end]), {
      'p.cmd': {
        run: (c) => c.park(0, { wakeAfter: 5 }),
        wake(c, data, signal) {
          trace.push(`${signal.kind}:${data}`)
          return signal.kind === 'input' ? c.park(1, { wakeAfter: 5 }) : c.park(Number(data) + 1)
        },
      },
    }),
  )
  vm.input({ kind: 'x' })
  vm.advance(0)
  vm.advance(5)
  expect(trace).toEqual(['input:0', 'timer:1', 'timer:2'])
})
it('长空闲跨度仅访问到期事件，与逐刻推进相同', () => {
  let wakes = 0
  const opts = options(program([node('park', 'p.cmd'), end]), {
    'p.cmd': {
      run: (c) => c.park(null, { wakeAfter: 5 }),
      wake(c) {
        wakes++
        return c.park(null)
      },
    },
  })
  const fast = Vm.start(opts)
  const slow = Vm.start(opts)
  fast.advance(1000)
  for (let i = 0; i < 1000; i++) slow.advance(1)
  expect(fast.snapshot()).toEqual(slow.snapshot())
  expect(wakes).toBe(2)
  fast.advance(1_000_000_000)
  expect(fast.state.clock.tick).toBe(1_000_001_000)
  expect(wakes).toBe(2)
})
it('零时长动效和 advance(0) 不产生多余延迟', () => {
  const vm = Vm.start(
    options(
      program([
        node('fx', 'p.fx', {}, { wait: true }),
        node('w', 'core.wait', { duration: lit(0) }),
        end,
      ]),
      {
        'p.fx': {
          run(c) {
            c.effect({}, { duration: 0 })
            return c.done()
          },
        },
      },
    ),
  )
  vm.advance(0)
  expect(vm.status).toBe('ended')
  expect(vm.state.timers).toEqual([])
  expect(vm.state.clock.tick).toBe(0)
})
it('未停靠时的输入被丢弃并记录', () => {
  const log: VmLogEntry[] = []
  const vm = Vm.start(
    options(
      program([node('w', 'core.wait', { duration: lit(5) }), end]),
      {},
      { host: { log: (e) => log.push(e) } },
    ),
  )
  vm.input({ kind: 'x' })
  vm.advance(0)
  expect(log[0]?.kind).toBe('dropped-input')
  expect(vm.status).toBe('running')
})
it('失败事务不发出动效，宿主 sink 抛错不影响逻辑', () => {
  const effects: unknown[] = []
  const bad = Vm.start(
    options(
      program([node('fx', 'p.fx'), end]),
      {
        'p.fx': {
          run(c) {
            c.effect({}, { duration: 10 })
            throw Error('no')
          },
        },
      },
      { host: { effect: (e) => effects.push(e) } },
    ),
  )
  expect(bad.status).toBe('halted')
  expect(bad.state.fibers[0]?.effectsUntil).toBe(0)
  expect(effects).toEqual([])
  const good = Vm.start(
    options(
      program([node('fx', 'p.fx'), end]),
      {
        'p.fx': {
          run(c) {
            c.effect({}, { duration: 0 })
            return c.done()
          },
        },
      },
      {
        host: {
          effect() {
            throw Error('sink')
          },
        },
      },
    ),
  )
  expect(good.status).toBe('ended')
})
it.each([-1, 1.5, Infinity, NaN])('非法逻辑时长报错：%s', (ms) => {
  const vm = Vm.start(
    options(program([node('p', 'p.cmd'), end]), {
      'p.cmd': { run: (c) => c.park(null, { wakeAfter: ms }) },
    }),
  )
  expect(vm.diagnostic?.code).toBe('HS6027')
})
it('嵌套 parallel 不在外层块体中提前等待', () => {
  const times: number[] = []
  const commands: Record<string, CommandDefinition> = {
    'p.fx': {
      waits: true,
      run(c) {
        times.push(c.now)
        c.effect({}, { duration: 10 })
        return c.done()
      },
    },
  }
  const vm = Vm.start(
    options(
      program([
        node(
          'outer',
          'core.parallel',
          {},
          {
            body: [
              node('inner', 'core.parallel', {}, { body: [node('a', 'p.fx')] }),
              node('b', 'p.fx'),
            ],
          },
        ),
        end,
      ]),
      commands,
    ),
  )
  expect(times).toEqual([0, 0])
  vm.advance(10)
  expect(vm.status).toBe('ended')
  expect(vm.state.clock.tick).toBe(10)
})
it('同一刻跨多次 advance 的步数不会重置', () => {
  const vm = Vm.start(
    options(
      program([node('p', 'p.cmd'), end]),
      { 'p.cmd': { run: (c) => c.park(null), wake: (c) => c.park(null) } },
      { stepLimit: 3 },
    ),
  )
  for (let i = 0; i < 3; i++) {
    vm.input({ kind: 'x' })
    vm.advance(0)
  }
  expect(vm.diagnostic?.code).toBe('HS6026')
})
it('零时长 timer 无限自唤醒仍受同刻步数限制', () => {
  const vm = Vm.start(
    options(
      program([node('p', 'p.cmd'), end]),
      {
        'p.cmd': {
          run: (c) => c.park(null, { wakeAfter: 0 }),
          wake: (c) => c.park(null, { wakeAfter: 0 }),
        },
      },
      { stepLimit: 5 },
    ),
  )
  vm.advance(0)
  expect(vm.diagnostic?.code).toBe('HS6026')
  expect(vm.state.clock.tick).toBe(0)
})
