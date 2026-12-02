import { expect, it } from 'vitest'
import type { CommandDefinition, MountContext } from '../plugin/types'
import { copy, type VmOptions } from './state'
import { end, lit, loadVm, node, options, program } from './test-support'
import { Vm } from './vm'

const say: CommandDefinition = { foreground: true, run: (c) => c.park(null), wake: (c) => c.done() }
function go(vm: Vm): void {
  vm.input({ kind: 'go' })
  vm.advance(0)
}
function line(vm: Vm): string | undefined {
  return vm.state.fibers
    .find((f) => f.id === vm.state.foreground.at(-1))
    ?.frames.at(-1)
    ?.path.at(-1)?.node
}
function simple(extra: Partial<VmOptions> = {}): Vm {
  return Vm.start(
    options(
      program([node('a', 'p.say'), node('b', 'p.say'), node('c', 'p.say'), end]),
      { 'p.say': say },
      extra,
    ),
  )
}
it('rolls back to the previous interaction or the latest one after ending and keeps counts consistent with state', () => {
  const vm = simple()
  expect(vm.history).toEqual({ back: 0, forward: 0 })
  expect(vm.rollback()).toBe(false)
  go(vm)
  expect(line(vm)).toBe('b')
  expect(vm.history.back).toBe(1)
  go(vm)
  const c = vm.save().state
  expect(vm.history.back).toBe(2)
  go(vm)
  expect(vm.status).toBe('ended')
  expect(vm.history).toEqual({ back: 3, forward: 0 })
  expect(vm.rollback()).toBe(true)
  expect(vm.state).toBe(c)
  expect(vm.status).toBe('running')
  expect(vm.rollback()).toBe(true)
  expect(line(vm)).toBe('b')
  expect(vm.history).toEqual({ back: 1, forward: 1 })
  expect(vm.rollforward()).toBe(true)
  expect(line(vm)).toBe('c')
  expect(vm.history).toEqual({ back: 2, forward: 0 })
  expect(vm.rollforward()).toBe(false)
})
it('avoids duplicate records when a timer wakes and reparks an instance and restores the latest snapshot after departure', () => {
  const vm = Vm.start(
    options(program([node('a', 'p.say'), node('b', 'p.timer'), end]), {
      'p.say': say,
      'p.timer': {
        foreground: true,
        run: (c) => c.park(0, { wakeAfter: 1 }),
        wake: (c, d) => c.park(Number(d) + 1, { wakeAfter: 1 }),
      },
    }),
  )
  go(vm)
  const original = vm.save().state
  vm.advance(3)
  expect(vm.history).toEqual({ back: 2, forward: 0 })
  expect(vm.rollback()).toBe(true)
  expect(vm.state).toBe(original)
  expect(vm.history).toEqual({ back: 1, forward: 0 })
  expect(vm.rollback()).toBe(true)
  expect(line(vm)).toBe('a')
})
it('restores all fibers, timers, the queue, clock, random cursor and seq while retaining persistent state and read marks', () => {
  const ir = program([
    node('bg', 'p.bg'),
    node('a', 'p.say'),
    node('persistent', 'core.set', {
      target: { expr: { var: 'count', scope: 'persistent' } },
      value: { expr: { lit: 1 } },
      operator: lit('+='),
    }),
    node('b', 'p.say'),
    end,
  ])
  ir.persistent = { count: 0 }
  const vm = Vm.start(
    options(ir, {
      'p.bg': {
        run(c) {
          c.emit('fire')
          return c.detach(null, { wakeAfter: 10 })
        },
        events: { fire: {} },
        wake: (c) => c.park(null),
      },
      'p.say': {
        ...say,
        run(c) {
          c.random.next()
          c.random.stream('vn.line').int(0, 9)
          return c.park(null, { wakeAfter: 100 })
        },
      },
    }),
  )
  const a = copy(vm.save().state)
  expect(a.rng.streams).toEqual({ 'vn.line': 1 })
  expect(a.queue).toHaveLength(1)
  expect(a.timers).toHaveLength(2)
  vm.advance(5)
  go(vm)
  const b = copy(vm.save().state)
  expect(b.rng.streams).toEqual({ 'vn.line': 2 })
  expect(vm.persistent.vars.count).toBe(1)
  expect(vm.rollback()).toBe(true)
  expect(vm.state).toEqual(a)
  expect(vm.persistent.vars.count).toBe(1)
  expect(vm.isRead('a')).toBe(true)
  vm.advance(5)
  go(vm)
  expect(vm.state).toEqual(b)
  expect(vm.persistent.vars.count).toBe(2)
})
it.each([0, 1, 2, 200])(
  'evicts the oldest records at capacity %i and disables history at zero',
  (rollback) => {
    const vm = simple({ rollback })
    go(vm)
    go(vm)
    expect(vm.history.back).toBe(Math.max(0, Math.min(3, rollback) - 1))
    let back = 0
    while (vm.rollback()) back++
    expect(back).toBe(Math.max(0, Math.min(3, rollback) - 1))
    if (!rollback) {
      expect(vm.rollforward()).toBe(false)
      go(vm)
      expect(vm.rollback()).toBe(false)
    }
  },
)
it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, '2', false])(
  'synchronously rejects invalid rollback capacity %s',
  (rollback) => {
    const opts = options(program([node('a', 'p.say'), end]), { 'p.say': say })
    const save = Vm.start(opts).save()
    expect(() => Vm.start({ ...opts, rollback: rollback as number })).toThrow(RangeError)
    expect(() => Vm.load({ ...opts, rollback: rollback as number }, save)).toThrow(RangeError)
  },
)
it('unmounts newer fibers first from the inside out and mounts older fibers first from the outside in without calling cancel', () => {
  const trace: string[] = []
  const def = (name: string, base: CommandDefinition): CommandDefinition => ({
    ...base,
    mount: () => {
      trace.push(`mount:${name}`)
    },
    unmount: () => {
      trace.push(`unmount:${name}`)
    },
    cancel: () => {
      throw Error('cancel during rollback')
    },
  })
  const vm = Vm.start(
    options(
      program([
        node(
          'outer',
          'p.outer',
          {},
          { body: [node('bg', 'p.bg'), node('a', 'p.a'), node('b', 'p.b')] },
        ),
        end,
      ]),
      {
        'p.outer': def('outer', { run: (c) => c.enterBody() }),
        'p.bg': def('bg', { run: (c) => c.detach(null) }),
        'p.a': def('a', say),
        'p.b': def('b', say),
      },
    ),
  )
  go(vm)
  trace.length = 0
  expect(vm.rollback()).toBe(true)
  expect(trace).toEqual([
    'unmount:bg',
    'unmount:b',
    'unmount:outer',
    'mount:outer',
    'mount:a',
    'mount:bg',
  ])
  expect(vm.diagnostic).toBeUndefined()
})
it('logs an unmount error, skips remaining unmounts and restores anyway, but returns halted on a mount error', () => {
  const trace: string[] = [],
    logs: string[] = []
  let failUnmount = false,
    failMount = false
  const opts = options(
    program([
      node('outer', 'p.outer', {}, { body: [node('a', 'p.say'), node('b', 'p.say')] }),
      end,
    ]),
    {
      'p.outer': {
        run: (c) => c.enterBody(),
        unmount: () => {
          trace.push('outer')
        },
      },
      'p.say': {
        ...say,
        unmount() {
          trace.push('say')
          if (failUnmount) throw Error('UI')
        },
        mount() {
          if (failMount) throw Error('mount')
        },
      },
    },
    { host: { log: (e) => logs.push(e.kind) } },
  )
  const vm = Vm.start(opts)
  go(vm)
  trace.length = 0
  failUnmount = true
  expect(vm.rollback()).toBe(true)
  expect(trace).toEqual(['say'])
  expect(logs).toEqual(['unmount-failed'])
  expect(vm.status).toBe('running')
  failMount = true
  expect(vm.rollforward()).toBe(true)
  expect(vm.status).toBe('halted')
  expect(vm.diagnostic?.params).toMatchObject({ callback: 'mount' })
  expect(loadVm(opts, vm.save()).status).toBe('halted')
})
it('rolls back after execution failure, clears the halt diagnostic and omits the failed departure', () => {
  let fail = false
  const vm = Vm.start(
    options(program([node('a', 'p.say'), node('b', 'p.say'), end]), {
      'p.say': {
        ...say,
        wake(c) {
          if (fail) throw Error('bad')
          return c.done()
        },
      },
    }),
  )
  go(vm)
  fail = true
  go(vm)
  expect(vm.status).toBe('halted')
  expect(vm.history.back).toBe(1)
  expect(vm.rollback()).toBe(true)
  expect(line(vm)).toBe('a')
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.status).toBe('running')
})
it.each([true, false])(
  'rejects stale mount emits after rollback even with the same instance and epoch when dev=%s',
  (dev) => {
    const contexts: MountContext[] = [],
      logs: string[] = []
    const vm = Vm.start(
      options(
        program([node('a', 'p.say'), node('b', 'p.say'), end]),
        {
          'p.say': {
            ...say,
            events: { fire: {} },
            mount: (c) => {
              contexts.push(c)
            },
          },
        },
        { dev, host: { log: (e) => logs.push(e.kind) } },
      ),
    )
    const old = contexts[0]
    go(vm)
    expect(vm.rollback()).toBe(true)
    const before = vm.save().state
    if (dev) expect(() => old?.emit('fire')).toThrow(expect.objectContaining({ code: 'HS6024' }))
    else {
      old?.emit('fire')
      expect(logs).toContain('stale-context')
    }
    expect(vm.state).toBe(before)
    contexts.at(-1)?.emit('fire')
    expect(vm.state.queue).toHaveLength(1)
  },
)
it.each(['save', 'rollback', 'rollforward'] as const)(
  'reports HS6034 for %s inside a callback without changing state',
  (method) => {
    let vm: Vm
    vm = Vm.start(
      options(program([node('a', 'p.say'), end]), {
        'p.say': {
          ...say,
          wake(c) {
            const before = vm.snapshot()
            expect(() => vm[method]()).toThrow(expect.objectContaining({ code: 'HS6034' }))
            expect(vm.snapshot()).toBe(before)
            return c.park(null)
          },
        },
      }),
    )
    go(vm)
    expect(vm.diagnostic).toBeUndefined()
  },
)
