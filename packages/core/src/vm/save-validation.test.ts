import { expect, expectTypeOf, it, vi } from 'vitest'
import { Recorder, RUNTIME_VERSION, validateRecording } from '../index'
import { reconcileState } from './reconcile'
import { type SaveData, validateSave } from './save'
import { copy, type ReadonlyJson } from './state'
import { end, node, options, program } from './test-support'
import { Vm } from './vm'

const opts = options(program([node('say', 'p.say'), end]), {
  'p.say': { foreground: true, run: (c) => c.park(null, { wakeAfter: 10 }) },
})
function saved(): SaveData {
  return JSON.parse(JSON.stringify(Vm.start(opts).save()))
}
function change(save: SaveData, path: string, value: unknown): void {
  const keys = path.split('/').slice(1)
  let object = save as unknown as Record<string, unknown>
  for (const key of keys.slice(0, -1)) object = object[key] as Record<string, unknown>
  const key = keys.at(-1) as string
  if (value === undefined) delete object[key]
  else object[key] = value
}
const act = '/state/fibers/0/frames/0/path/0'
it.each([
  ['/format', 2],
  ['/runtime', undefined],
  ['/game', undefined],
  ['/content', undefined],
  ['/state/vars', []],
  ['/state/rng/seed', -1],
  ['/state/rng/counter', '0'],
  ['/state/clock/tick', 0.5],
  ['/state/epoch', -1],
  ['/state/seq', null],
  ['/state/slices', null],
  ['/state/plays', []],
  ['/state/blocks', []],
  ['/state/fibers', {}],
  ['/state/fibers/0/id', 1],
  ['/state/fibers/0/kind', 'alien'],
  ['/state/fibers/0/frames', []],
  ['/state/fibers/0/frames/0/label', null],
  ['/state/fibers/0/frames/0/locals', []],
  ['/state/fibers/0/frames/0/path', {}],
  [`${act}/sig`, undefined],
  [`${act}/node`, 1],
  [`${act}/instance`, 3],
  [`${act}/args`, []],
  [`${act}/effectsUntil`, -1],
  [`${act}/wait/kind`, 'unknown'],
  [`${act}/wait/data`, undefined],
  ['/state/foreground/0', 'missing'],
  ['/state/timers/0/at', '10'],
  ['/state/timers/0/fiber', null],
  ['/state/queue', null],
] as const)('reports HS6039 with the exact path for invalid save field %s', (path, value) => {
  const save = saved()
  change(save, path, value)
  expect(() => Vm.load(opts, save)).toThrow(
    expect.objectContaining({ code: 'HS6039', params: { path } }),
  )
})
it.each([
  [{ kind: 'child', slot: { body: false } }, `${act}/wait/slot/body`],
  [{ kind: 'child', slot: { item: 1 } }, `${act}/wait/slot/item`],
  [{ kind: 'child', slot: { body: true, item: 'i' } }, `${act}/wait/slot`],
  [
    { kind: 'child', slot: { handler: 'h' }, event: { target: 'i', name: 'use', args: 1 } },
    `${act}/wait/event/args`,
  ],
] as const)('validates child containers and inline events in case %#', (wait, path) => {
  const save = saved()
  change(save, `${act}/wait`, wait)
  expect(() => Vm.load(opts, save)).toThrow(
    expect.objectContaining({ code: 'HS6039', params: { path } }),
  )
})
it('rejects invalid fields in handler metadata, loops, block state and the event queue', () => {
  const cases: [string, unknown, string][] = [
    ['/state/blocks', { 'a/b~': { once: false } }, '/state/blocks/a~1b~0/once'],
    [`${act}/loop`, { items: [], index: -1 }, `${act}/loop/index`],
    [
      '/state/fibers/0/handler',
      { target: 1, id: 'h', event: {} },
      '/state/fibers/0/handler/target',
    ],
    [
      '/state/queue',
      [{ tick: 0, seq: 2, input: { kind: 'event', target: 'i', name: 'x', args: {} } }],
      '/state/queue/0/input/args',
    ],
    ['/state/queue', [{ tick: 0, seq: 2 }], '/state/queue/0'],
  ]
  for (const [path, value, error] of cases) {
    const save = saved()
    change(save, path, value)
    expect(() => Vm.load(opts, save)).toThrow(
      expect.objectContaining({ code: 'HS6039', params: { path: error } }),
    )
  }
})
it('rejects cycles, functions and accessors during JSON validation without invoking accessors', () => {
  const getter = vi.fn(() => 1)
  for (const value of [
    () => {},
    Object.defineProperty({}, 'bad', { get: getter, enumerable: true }),
  ]) {
    const save = saved()
    Object.assign(save.state.vars, { value })
    expect(() => Vm.load(opts, save)).toThrow(expect.objectContaining({ code: 'HS6039' }))
  }
  const save = saved()
  Object.assign(save.state.vars, { cycle: save })
  expect(() => Vm.load(opts, save)).toThrow(expect.objectContaining({ code: 'HS6039' }))
  expect(getter).not.toHaveBeenCalled()
})
it('shares committed state with the save envelope, ignores shell fields and allows saves while running, ended or halted', () => {
  const vm = Vm.start(opts)
  const save = vm.save()
  expectTypeOf(save).toEqualTypeOf<ReadonlyJson<SaveData>>()
  expectTypeOf<typeof Vm.load>().parameter(1).toEqualTypeOf<ReadonlyJson<SaveData>>()
  expect(save).toMatchObject({ format: 1, runtime: RUNTIME_VERSION, game: null, content: null })
  expect(save.state).toBe(vm.state)
  expect(save).not.toHaveProperty('persistent')
  expect(Vm.load(opts, save).kind).toBe('resumed')
  const envelope = { ...save, createdAt: 'today', thumbnail: 'image', label: 'one' }
  expect(Vm.load(opts, envelope).kind).toBe('resumed')
  const ended = Vm.start(options(program([end])))
  expect(Vm.load(options(program([end])), ended.save()).kind).toBe('resumed')
  const halted = Vm.start(options(program([node('bad', 'p.bad'), end])))
  expect(halted.status).toBe('halted')
  expect(halted.save().state).toBe(halted.state)
})
it('rejects saves from another game before migration and includes game identity in the diagnostic', () => {
  const migrate = vi.fn((save: SaveData) => save)
  const save = { ...saved(), game: { id: 'old', version: '1' } }
  expect(() => Vm.load({ ...opts, game: { id: 'new', version: '2' }, migrate }, save)).toThrow(
    expect.objectContaining({ code: 'HS6040', params: { expected: 'new', actual: 'old' } }),
  )
  expect(migrate).not.toHaveBeenCalled()
})
it.each(['different', 'same', 'unknown-save', 'unknown-host'] as const)(
  'checks migration version conditions and migrates before filling missing values for %s',
  (mode) => {
    const save = saved()
    save.game = mode === 'unknown-save' ? null : { id: 'g', version: '1' }
    save.state.vars = { old: 9 }
    const before = copy(save)
    const migrate = vi.fn((data: SaveData, from: string) => {
      expect(from).toBe('1')
      data.state.vars.kept = data.state.vars.old ?? null
      delete data.state.vars.old
      return data
    })
    const result = Vm.load(
      {
        ...opts,
        program: { ...opts.program, state: { kept: 0, added: [1] } },
        game:
          mode === 'unknown-host' ? undefined : { id: 'g', version: mode === 'same' ? '1' : '2' },
        migrate,
      },
      save,
    )
    expect(result.kind).toBe('resumed')
    expect(save).toEqual(before)
    expect(migrate).toHaveBeenCalledTimes(mode === 'different' ? 1 : 0)
    expect(result.report.migrated).toEqual(mode === 'different' ? { from: '1', to: '2' } : null)
    if (result.kind === 'resumed')
      expect(result.vm.state.vars).toEqual({ kept: mode === 'different' ? 9 : 0, added: [1] })
  },
)
it('reports the specified diagnostics for migration exceptions and invalid results', () => {
  const save = { ...saved(), game: { id: 'g', version: '1' } }
  const current = { ...opts, game: { id: 'g', version: '2' } }
  expect(() =>
    Vm.load(
      {
        ...current,
        migrate: () => {
          throw Error('broken')
        },
      },
      save,
    ),
  ).toThrow(
    expect.objectContaining({ code: 'HS6021', params: { callback: 'migrate', message: 'broken' } }),
  )
  expect(() =>
    Vm.load({ ...current, migrate: (s) => ({ ...s, format: 2 }) as unknown as SaveData }, save),
  ).toThrow(expect.objectContaining({ code: 'HS6039', params: { path: 'migrate/format' } }))
})
it('reconciles state and slices, retains persistent values, sorts the report and evaluates the hot reload flag without side effects', () => {
  const save = saved()
  save.state.vars = { zOld: 1, aOld: 2, kept: 'old type' }
  save.state.slices = { zUnknown: 1, aUnknown: 2 }
  const defaults = { zNew: [1], aNew: { n: 2 }, kept: 3 }
  const current = {
    ...opts,
    dev: false,
    program: { ...opts.program, state: defaults, persistent: { z: 0, a: 1, keep: 2 } },
    persistent: { vars: { keep: 'old', extra: 7 }, plays: { cleared: true } },
    slices: { z: { initial: [1] }, a: { initial: {} } },
  }
  const before = copy(save)
  const result = Vm.load(current, save)
  expect(result.report).toMatchObject({
    vars: { added: ['aNew', 'zNew'], dropped: ['aOld', 'zOld'] },
    persistent: { added: ['a', 'z'] },
    slices: { added: ['a', 'z'], unknown: ['aUnknown', 'zUnknown'] },
  })
  if (result.kind !== 'resumed') throw Error('expected resumed')
  expect(result.vm.state.vars).toEqual({ ...defaults, kept: 'old type' })
  expect(result.vm.state.vars.aNew).not.toBe(defaults.aNew)
  expect(result.vm.state.slices).toEqual({ zUnknown: 1, aUnknown: 2, a: {}, z: [1] })
  for (const vm of [result.vm, Vm.start(current)]) {
    expect(vm.persistent).toEqual({
      vars: { z: 0, a: 1, keep: 'old', extra: 7 },
      plays: { cleared: true },
    })
    expect(vm.persistent.plays).not.toBe(current.persistent.plays)
  }
  expect(reconcileState(current, save.state, true).state.vars).toEqual({
    ...save.state.vars,
    aNew: { n: 2 },
    zNew: [1],
  })
  expect(save).toEqual(before)
})
it('returns identical state and reports on repeated loads and uses content identity only for reporting', () => {
  const save = { ...saved(), content: { ir: 'old', plugins: { p: '1' } } }
  const current = { ...opts, content: { ir: 'new', plugins: { p: '2' } } }
  const a = Vm.load(current, save),
    b = Vm.load(current, save)
  expect(a.report).toEqual(b.report)
  expect(a.report.contentChanged).toBe(true)
  if (a.kind !== 'resumed' || b.kind !== 'resumed') throw Error('expected resumed')
  expect(a.vm.save()).toEqual(b.vm.save())
  expect(Vm.load({ ...opts, content: save.content }, save).report.contentChanged).toBe(false)
  expect(Vm.load(opts, save).report.contentChanged).toBeNull()
  expect(Vm.load(current, saved()).report.contentChanged).toBeNull()
})

it.each([
  [[], ''],
  [null, ''],
  [{ abc: -1 }, '/abc'],
  [{ abc: 0.5 }, '/abc'],
  [{ abc: 2 ** 53 }, '/abc'],
  [{ 'x/~': 1 }, '/x~1~0'],
  [{ 'logic..x': 0 }, '/logic..x'],
  [{ main: 0 }, '/main'],
] as const)('rejects invalid stream counters at their JSON pointer %#', (streams, suffix) => {
  const save = saved()
  change(save, '/state/rng/streams', streams)
  expect(() => Vm.load(opts, save)).toThrow(
    expect.objectContaining({
      code: 'HS6039',
      params: { path: `/state/rng/streams${suffix}` },
    }),
  )
})

it('rejects a non-string logic digest in saves and recordings', () => {
  const rec = Recorder.start({ ...opts, content: { ir: 'test', plugins: {} } })
  for (const [value, validate, code] of [
    [rec.vm.save(), validateSave, 'HS6039'],
    [rec.recording(), validateRecording, 'HS6043'],
  ] as const) {
    const invalid = { ...value, content: { ...value.content, logic: 42 } }
    expect(() => validate(invalid)).toThrow(
      expect.objectContaining({ code, params: { path: '/content/logic' } }),
    )
  }
})
