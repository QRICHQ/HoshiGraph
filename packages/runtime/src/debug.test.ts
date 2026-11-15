import { type StatePreset, Vm, type VmOptions } from '@hoshigraph/core'
import { expect, it, vi } from 'vitest'
import { end, node, options, program, set } from '../../core/src/vm/test-support'
import { DebugSession, type PresetStore } from './debug'

function fixture() {
  const ir = program([set('increment', 'score', { lit: 1 }, '+='), node('wait', 'p.wait'), end], {
    score: 0,
  })
  ir.persistent = { cleared: false }
  ir.labels.other = {
    name: 'other',
    params: [],
    src: { f: 0, s: 20, e: 25 },
    body: [node('other', 'p.wait'), end],
  }
  ir.labels.parameterized = {
    name: 'parameterized',
    params: ['x'],
    src: { f: 0, s: 0, e: 1 },
    body: [],
  }
  const opts = options(
    ir,
    { 'p.wait': { foreground: true, run: (ctx) => ctx.park(null) } },
    { slices: { inventory: { initial: [], owner: 'p' } } },
  )
  let vm = Vm.start(opts)
  const debug = new DebugSession({
    vm: () => vm,
    options: () => ({
      ...opts,
      persistent: structuredClone(vm.persistent) as VmOptions['persistent'],
    }),
    lines: () => ({ 'test.hoshi': [0, 10, 20] }),
    restore(save, persistent) {
      const result = Vm.load({ ...opts, persistent }, save)
      if (result.kind !== 'resumed') throw new Error('Unexpected unresolved save')
      vm.dispose()
      vm = result.vm
    },
  })
  const presets = new Map<string, StatePreset>([
    [
      'route',
      {
        from: 'other',
        vars: { score: 10 },
        persistent: { cleared: true },
        slices: { inventory: ['key'] },
      },
    ],
  ])
  const store: PresetStore = {
    list: async () => [...presets.keys()],
    read: async (name) => {
      const preset = presets.get(name)
      if (!preset) throw new Error('Preset missing')
      return preset
    },
    write: async (name, preset) => {
      presets.set(name, preset)
    },
  }
  debug.connect(store)
  return { debug, vm: () => vm, presets }
}
it('patches via a new VM, exposes execution locations and clears history', async () => {
  const { debug, vm } = fixture()
  const old = vm()
  await expect(
    debug.handle('state.set', {
      vars: { score: 5 },
      slices: { inventory: ['key'] },
      persistent: { cleared: true },
    }),
  ).resolves.toBeNull()
  expect(vm()).not.toBe(old)
  expect(vm().history).toEqual({ back: 0, forward: 0 })
  await expect(debug.handle('state.get', {})).resolves.toMatchObject({
    state: { vars: { score: 5 }, slices: { inventory: ['key'] } },
    persistent: { vars: { cleared: true } },
  })
  await expect(debug.handle('exec.where', {})).resolves.toMatchObject({
    foreground: ['f1'],
    fibers: [{ frames: [{ source: { file: 'test.hoshi', line: 1 } }] }],
  })
})
it('jumps preserving vars, applies presets before entry execution, and saves declared values', async () => {
  const { debug, vm, presets } = fixture()
  await debug.handle('exec.jump', { label: 'other' })
  expect(vm().state.vars.score).toBe(1)
  expect(vm().waiting()?.label).toBe('other')
  await debug.handle('presets.apply', { name: 'route' })
  expect(vm().state.vars.score).toBe(10)
  expect(vm().persistent.vars.cleared).toBe(true)
  expect(vm().state.slices.inventory).toEqual(['key'])
  await debug.handle('exec.jump', { label: 'start', preset: 'route' })
  expect(vm().state.vars.score).toBe(11)
  await debug.handle('presets.save', { name: 'saved', from: 'other' })
  expect(presets.get('saved')).toEqual({
    from: 'other',
    vars: { score: 11 },
    slices: { inventory: ['key'] },
    persistent: { cleared: true },
  })
  await expect(debug.handle('presets.list', {})).resolves.toEqual(['route', 'saved'])
})
it('uses JSON-RPC errors and lists unknown declarations without changing the VM', async () => {
  const { debug, vm } = fixture()
  const old = vm()
  await expect(debug.handle('missing', {})).rejects.toMatchObject({ code: -32601 })
  for (const [method, params] of [
    ['state.get', []],
    ['state.get', { unknown: true }],
    ['exec.jump', { label: 'missing' }],
    ['exec.jump', { label: 'parameterized' }],
    ['presets.apply', {}],
  ] as const)
    await expect(debug.handle(method, params)).rejects.toMatchObject({ code: -32602 })
  await expect(
    debug.handle('state.set', { vars: { z: 1, a: 2 }, persistent: { bad: 1 } }),
  ).rejects.toMatchObject({
    code: -32602,
    message: 'Unknown declared variables: persistent.bad, vars.a, vars.z',
  })
  expect(vm()).toBe(old)
})
it('publishes only the two protocol notifications and supports unsubscribe', () => {
  const { debug } = fixture()
  const listener = vi.fn()
  const off = debug.subscribe(listener)
  const issues = { compile: [], runtime: [] }
  const report = { how: 'exact', reason: 'Unchanged', at: null, load: null, assets: [] } as const
  debug.notify('diagnostic', issues)
  debug.notify('reloaded', { ...report, assets: [] })
  expect(listener.mock.calls).toEqual([
    [{ method: 'diagnostic', params: issues }],
    [{ method: 'reloaded', params: report }],
  ])
  off()
  debug.notify('diagnostic', issues)
  expect(listener).toHaveBeenCalledTimes(2)
})

it('restarts recordings at the successor save and replays retained deleted variables', async () => {
  const { createDevelopmentVm } = await import('./debug')
  const { replay } = await import('@hoshigraph/core')
  const runtime = createDevelopmentVm()
  const commands = {
    'p.wait': {
      foreground: true,
      run: (ctx: import('@hoshigraph/core').CommandContext) => ctx.park(null),
    },
  }
  const old = program([node('old', 'p.wait'), node('next', 'p.wait'), end], { removed: 7 })
  const vm = runtime.start(options(old, commands))
  vm.advance(10)
  expect(runtime.recording()?.entries).toHaveLength(1)
  const next = program([node('next', 'p.wait'), end])
  const loaded = runtime.reload(old, options(next, commands), vm.save(), { 'test.hoshi': [0, 1] })
  expect(loaded.report.how).toBe('successor')
  expect(loaded.report.at).toMatchObject({ file: 'test.hoshi', line: 2, col: 1 })
  const recording = runtime.recording()
  expect(recording?.entries).toEqual([])
  expect(recording?.options).toMatchObject({ keepDeletedVars: true, deferExecution: true })
  expect(recording?.initial.save?.state.vars.removed).toBe(7)
  loaded.vm.advance(5)
  expect(replay(runtime.recording(), { program: next, commands }).ok).toBe(true)
})

it('returns program defaults rather than live values through the typed protocol', async () => {
  const { debug, vm } = fixture()
  await debug.call('state.set', { vars: { score: 42 }, persistent: { cleared: true } })
  expect((await debug.call('state.get', {})).state.vars.score).toBe(42)
  const outline = await debug.call('program.outline', {})
  expect(outline).toEqual({
    labels: [
      { name: 'start', file: 'test.hoshi', line: 1, params: 0 },
      { name: 'parameterized', file: 'test.hoshi', line: 1, params: 1 },
      { name: 'other', file: 'test.hoshi', line: 3, params: 0 },
    ],
    vars: { score: 0 },
    persistent: { cleared: false },
    slices: ['inventory'],
  })
  outline.vars.score = -1
  expect((await debug.call('program.outline', {})).vars.score).toBe(0)
  await expect(debug.handle('program.outline', { unknown: true })).rejects.toMatchObject({
    code: -32602,
  })
  vm().dispose()
})

it('outlines labels in file and line order without a running VM', async () => {
  const ir = program([], { score: 0 })
  ir.files = ['a.hoshi', 'z.hoshi']
  ir.labels = {
    z: { name: 'z', params: [], src: { f: 1, s: 0, e: 1 }, body: [] },
    later: { name: 'later', params: ['a', 'b'], src: { f: 0, s: 20, e: 21 }, body: [] },
    first: { name: 'first', params: [], src: { f: 0, s: 0, e: 1 }, body: [] },
  }
  const debug = new DebugSession({
    vm: () => null,
    options: () => options(ir),
    lines: () => ({ 'a.hoshi': [0, 10, 20] }),
    restore: vi.fn(),
  })
  expect(await debug.call('program.outline', {})).toEqual({
    labels: [
      { name: 'first', file: 'a.hoshi', line: 1, params: 0 },
      { name: 'later', file: 'a.hoshi', line: 3, params: 2 },
      { name: 'z', file: 'z.hoshi', line: 1, params: 0 },
    ],
    vars: { score: 0 },
    persistent: {},
    slices: [],
  })
  await expect(debug.call('state.get', {})).rejects.toMatchObject({ code: -32000 })
})
