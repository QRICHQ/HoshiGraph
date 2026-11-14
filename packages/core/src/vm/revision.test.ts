import { expect, it } from 'vitest'
import { compiled, loadVm, options, stubs } from './test-support'
import { Vm } from './vm'

it('ignores pure clock commits, counts input, history, load and changed settings', () => {
  const opts = options(compiled('# start\nFirst\nSecond\n@end'), stubs().commands)
  const vm = Vm.start(opts)
  const revision = vm.revision
  vm.advance(1)
  vm.advance(100)
  expect(vm.revision).toBe(revision)
  vm.input({ kind: 'action', name: 'advance' })
  expect(vm.revision).toBeGreaterThan(revision)
  vm.advance(0)
  let previous = vm.revision
  expect(vm.rollback()).toBe(true)
  expect(vm.revision).toBeGreaterThan(previous)
  previous = vm.revision
  expect(vm.rollforward()).toBe(true)
  expect(vm.revision).toBeGreaterThan(previous)
  previous = vm.revision
  vm.input({ kind: 'setting', name: 'speed', value: 3 })
  expect(vm.revision).toBe(previous + 1)
  vm.input({ kind: 'setting', name: 'speed', value: 3 })
  expect(vm.revision).toBe(previous + 1)
  const loaded = loadVm(opts, vm.save())
  expect(loaded.revision).toBeGreaterThan(0)
  previous = loaded.revision
  loaded.advance(100)
  expect(loaded.revision).toBe(previous)
  vm.dispose()
  loaded.dispose()
})

it('counts persistent changes', () => {
  const opts = options(
    compiled('@persistent\n  flag = false\n# start\nFirst\n$ flag = true\nSecond\n@end'),
    stubs().commands,
  )
  const vm = Vm.start(opts)
  vm.input({ kind: 'action', name: 'advance' })
  const before = vm.revision
  vm.advance(0)
  expect(vm.revision).toBeGreaterThan(before)
  expect(vm.persistent.vars.flag).toBe(true)
  vm.dispose()
})

it.each(['', '@call helper\n# helper', '-> helper\n# helper'])(
  'ends a title entry naturally, including calls and jumps: %s',
  (body) => {
    const vm = Vm.start(
      options(compiled(`# _title\n${body}`), {}, { entry: '_title', rollback: 0 }),
    )
    expect(vm.status).toBe('ended')
    expect(vm.diagnostic).toBeUndefined()
    expect(vm.state.ended).toEqual({ ending: null })
    expect(vm.history).toEqual({ back: 0, forward: 0 })
    const snapshot = vm.snapshot()
    vm.advance(100)
    expect(vm.snapshot()).toBe(snapshot)
    vm.dispose()
  },
)
