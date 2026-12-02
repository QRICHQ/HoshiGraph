import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import type { JsonObject } from './state'
import { end, loadVm, node, options, program } from './test-support'
import { Vm } from './vm'

const say: CommandDefinition = { foreground: true, run: (c) => c.park(null), wake: (c) => c.done() }
function go(vm: Vm, input: JsonObject = { kind: 'go' }): void {
  vm.input(input as { kind: string })
  vm.advance(0)
}
function sequence(): Vm {
  return Vm.start(
    options(program([node('a', 'p.say'), node('b', 'p.say'), node('c', 'p.say'), end]), {
      'p.say': say,
    }),
  )
}
it("retains the future on identical input and reads the replacement state's clock after rollforward", () => {
  const vm = sequence()
  go(vm, { kind: 'go', nested: { a: 1, b: 2 } })
  go(vm)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollback()).toBe(true)
  expect(vm.history).toEqual({ back: 0, forward: 2 })
  vm.advance(50)
  go(vm, { nested: { b: 2, a: 1 }, kind: 'go' })
  expect(vm.history).toEqual({ back: 1, forward: 1 })
  expect(vm.state.clock.tick).toBe(50)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollforward()).toBe(true)
  expect(vm.state.clock.tick).toBe(50)
  expect(vm.rollforward()).toBe(true)
  expect(vm.history).toEqual({ back: 2, forward: 0 })
})
it('discards the old future on different input even if it reaches the same instance', () => {
  const vm = sequence()
  go(vm)
  go(vm)
  vm.rollback()
  vm.rollback()
  go(vm, { kind: 'different' })
  expect(vm.history).toEqual({ back: 1, forward: 0 })
  expect(vm.rollforward()).toBe(false)
})
it('discards later history when a timed choice expires after rollback', () => {
  const vm = Vm.start(
    options(program([node('choice', 'p.choice'), node('b', 'p.say'), node('c', 'p.say'), end]), {
      'p.say': say,
      'p.choice': { ...say, run: (c) => c.park(null, { wakeAfter: 10 }) },
    }),
  )
  go(vm)
  go(vm)
  vm.rollback()
  vm.rollback()
  vm.advance(10)
  expect(vm.history).toEqual({ back: 1, forward: 0 })
  expect(vm.rollforward()).toBe(false)
})
it('compares only the first departure from an instance and prevents rollforward while parked again', () => {
  const vm = Vm.start(
    options(program([node('a', 'p.repark'), node('b', 'p.say'), node('c', 'p.say'), end]), {
      'p.say': say,
      'p.repark': {
        ...say,
        wake(c, d) {
          return d === null ? c.park(1) : c.done()
        },
      },
    }),
  )
  go(vm)
  go(vm)
  go(vm)
  vm.rollback()
  vm.rollback()
  go(vm)
  expect(vm.history).toEqual({ back: 1, forward: 0 })
  expect(vm.rollforward()).toBe(false)
  go(vm, { kind: 'second-input-can-differ' })
  expect(vm.history).toEqual({ back: 1, forward: 1 })
})
it('discards the future when the next instance changes despite the same departure reason', () => {
  const vm = Vm.start(
    options(
      program([
        node('a', 'p.say'),
        node('branch', 'p.branch'),
        node('b', 'p.say'),
        node('c', 'p.say'),
        end,
      ]),
      {
        'p.say': say,
        'p.branch': {
          run(c) {
            return c.now > 0 ? c.detach(null) : c.done()
          },
        },
      },
    ),
  )
  go(vm)
  go(vm)
  vm.rollback()
  vm.rollback()
  vm.advance(10)
  go(vm)
  expect(vm.history).toEqual({ back: 1, forward: 0 })
})
it('starts independent rollback and rollforward history at the loaded park', () => {
  const opts = options(program([node('a', 'p.say'), node('b', 'p.say'), end]), { 'p.say': say })
  const vm = Vm.start(opts)
  go(vm)
  vm.rollback()
  expect(vm.history.forward).toBe(1)
  const restored = loadVm(opts, vm.save())
  expect(restored.history).toEqual({ back: 0, forward: 0 })
  expect(restored.rollforward()).toBe(false)
  go(restored)
  expect(restored.rollback()).toBe(true)
  expect(restored.rollforward()).toBe(true)
})
it('defaults to 200 entries and counts consecutive successful history moves', () => {
  const vm = Vm.start(
    options(program([...Array.from({ length: 205 }, (_, i) => node(`s${i}`, 'p.say')), end]), {
      'p.say': say,
    }),
  )
  for (let i = 0; i < 204; i++) go(vm)
  expect(vm.history).toEqual({ back: 199, forward: 0 })
  let back = 0
  while (vm.rollback()) back++
  expect(back).toBe(199)
  expect(vm.history.forward).toBe(199)
  let forward = 0
  while (vm.rollforward()) forward++
  expect(forward).toBe(199)
})
