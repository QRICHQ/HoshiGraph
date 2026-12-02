import * as script from '@hoshigraph/script'
import { canonicalJson, fnv1a64, type JsonValue } from '@hoshigraph/script'
import { describe, expect, it, vi } from 'vitest'
import type { EffectRecord, Recording, VmOperation, VmOptions } from '../index'
import { Vm } from '../index'
import { end, node, options, program } from '../vm/test-support'
import * as hashing from './hash'
import { Recorder } from './recorder'
import { validateRecording } from './recording'
import { replay } from './replay'

function setup(): VmOptions {
  return options(program([node('one', 'p.say'), node('two', 'p.say'), end]), {
    'p.say': {
      foreground: true,
      run(ctx) {
        ctx.effect({ name: ctx.node.id }, { duration: 0 })
        return ctx.park(null)
      },
      wake(ctx) {
        ctx.effect({ name: 'wake' }, { duration: 0 })
        return ctx.done()
      },
      prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
    },
  })
}
function recording(): Recording {
  const rec = Recorder.start(setup())
  rec.vm.input({ kind: 'next' })
  rec.vm.advance(0)
  return rec.recording()
}
it('records each operation, merges advances only between inputs and returns independent snapshots on repeated reads', () => {
  const rec = Recorder.start(setup())
  rec.vm.advance(1)
  rec.vm.advance(2)
  rec.vm.input({ kind: 'next' })
  rec.vm.advance(0)
  rec.vm.advance(4)
  const file = rec.recording()
  expect(file.entries.map((e) => e.op)).toEqual(['advance', 'input', 'advance'])
  expect(file.entries[0]).toMatchObject({ tick: 0, to: 3 })
  expect(file.entries[2]).toMatchObject({ tick: 3, to: 7 })
  expect(file.options).toEqual({
    seed: 42,
    entry: 'start',
    rollback: 200,
    stepLimit: 100000,
    dev: true,
  })
  expect(file.initial).toEqual({
    persistent: {},
    read: [],
    settings: {},
    save: null,
    restart: false,
  })
  expect(rec.recording()).toEqual(file)
  file.entries.length = 0
  file.initial.settings.x = 3
  expect(rec.recording().entries).toHaveLength(3)
  expect(rec.recording().initial.settings).toEqual({})
  expect(replay(JSON.parse(JSON.stringify(rec.recording())), setup()).ok).toBe(true)
})
it('hashes lazily, computes one entry hash for 1000 frames and reuses it on repeated reads', () => {
  const spy = vi.spyOn(hashing, 'stateHash')
  const rec = Recorder.start(setup())
  expect(spy).toHaveBeenCalledTimes(0)
  for (let n = 0; n < 1000; n++) rec.vm.advance(16)
  expect(spy).toHaveBeenCalledTimes(1) // start finalized at the first operation
  expect(rec.recording().entries).toHaveLength(1)
  expect(spy).toHaveBeenCalledTimes(2)
  rec.recording()
  expect(spy).toHaveBeenCalledTimes(2)
  rec.vm.input({ kind: 'next' })
  expect(spy).toHaveBeenCalledTimes(2)
  rec.recording()
  expect(spy).toHaveBeenCalledTimes(3)
  spy.mockRestore()
})
it('attributes effects to start and individual entries and keeps recording when effect/log/operation observers throw', () => {
  const effects: EffectRecord[] = [],
    ops: VmOperation[] = [],
    logs: unknown[] = []
  const spy = vi.spyOn(hashing, 'stateHash')
  const rec = Recorder.start({
    ...setup(),
    host: {
      effect(e) {
        effects.push(e)
        throw new Error('sink')
      },
      operation(o) {
        ops.push(o)
        throw new Error('sink')
      },
      log: (e) => {
        logs.push(e)
      },
    },
  })
  rec.vm.input({ kind: 'next' })
  rec.vm.advance(0)
  rec.recording()
  expect(effects).toHaveLength(3)
  expect(ops.map((o) => o.op)).toEqual(['input', 'advance'])
  expect(spy.mock.calls.map((c) => c[0].effects.length)).toEqual([1, 0, 2])
  expect(replay(rec.recording(), setup()).ok).toBe(true)
  spy.mockRestore()
  const prod = Recorder.start({ ...setup(), dev: false, host: { log: (e) => logs.push(e) } })
  prod.vm.emit('gone', 'x')
  expect(logs).toMatchObject([{ kind: 'stale-context' }])
})
it('preserves the original save and flags in replayable recordings from resumed and restart', () => {
  const opts = setup(),
    save = JSON.parse(JSON.stringify(Vm.start(opts).save()))
  save.extra = 'kept'
  const resumed = Recorder.load(opts, save)
  expect(resumed.kind).toBe('resumed')
  if (resumed.kind === 'resumed') {
    expect(resumed.recorder.recording().initial).toMatchObject({ save, restart: false })
    expect(replay(resumed.recorder.recording(), opts).ok).toBe(true)
  }
  const changedOptions = { ...opts, program: program([node('replacement', 'p.say'), end]) }
  const changed = Recorder.load(changedOptions, save)
  expect(changed.kind).toBe('changed')
  if (changed.kind === 'changed') {
    if (!changed.restart) throw new Error('missing restart')
    const rec = changed.restart()
    expect(rec.recording().initial).toMatchObject({ save, restart: true })
    rec.vm.input({ kind: 'next' })
    rec.vm.advance(0)
    expect(replay(rec.recording(), changedOptions).ok).toBe(true)
  }
})
it('hashes scalars, arrays and sorted object keys structurally and caches shared subtrees by identity', () => {
  const opts = setup()
  opts.program.state.big = Array.from({ length: 5000 }, (_, n) => n)
  const vm = Vm.start(opts),
    capture = new hashing.Capture()
  function reference(value: JsonValue): string {
    if (value === null || typeof value !== 'object') return fnv1a64(canonicalJson(value))
    const body = Array.isArray(value)
      ? `[${value.map(reference).join(',')}]`
      : `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${reference(value[key] as JsonValue)}`)
          .join(',')}}`
    return fnv1a64(body)
  }
  const first = capture.take(vm)
  expect(hashing.stateHash(first)).toBe(reference(first as unknown as JsonValue))
  const spy = vi.spyOn(script, 'fnv1a64')
  vm.input({ kind: 'setting', name: 'speed', value: 40 })
  const next = capture.take(vm)
  expect(next).not.toBe(first)
  expect(next.effects).not.toBe(first.effects)
  expect(next.state).toBe(first.state)
  expect(hashing.stateHash(next)).not.toBe(hashing.stateHash(first))
  expect(spy.mock.calls.length).toBeLessThan(20)
  spy.mockRestore()
  const a = { ...next, settings: { a: 1, b: [2, 3] } },
    b = { ...next, settings: { b: [2, 3], a: 1 } }
  expect(hashing.stateHash(a)).toBe(hashing.stateHash(b))
  expect(hashing.stateHash({ ...b, settings: { b: [3, 2], a: 1 } })).not.toBe(hashing.stateHash(a))
})
it('uses a new effect array when merging advances after a read so cached effects stay current', () => {
  const opts = options(program([node('timer', 'p.timer'), end]), {
    'p.timer': {
      run: (ctx) => ctx.park(null, { wakeAfter: 1 }),
      wake(ctx) {
        ctx.effect({ tick: ctx.now }, { duration: 0 })
        return ctx.park(null, { wakeAfter: 1 })
      },
    },
  })
  const rec = Recorder.start(opts)
  rec.vm.advance(1)
  const first = rec.recording()
  rec.vm.advance(1)
  const second = rec.recording()
  expect(first.entries).toHaveLength(1)
  expect(second.entries).toHaveLength(1)
  expect(first.entries[0]).toMatchObject({ to: 1 })
  expect(second.entries[0]).toMatchObject({ to: 2 })
  expect(replay(first, opts).ok).toBe(true)
  expect(replay(second, opts).ok).toBe(true)
})

describe('reports HS6043 pointers for invalid recording structures', () => {
  const paths = [
    '/format',
    '/runtime',
    '/game',
    '/content',
    '/options',
    '/initial',
    '/start',
    '/entries',
    '/options/seed',
    '/options/entry',
    '/options/rollback',
    '/options/stepLimit',
    '/options/dev',
    '/initial/persistent',
    '/initial/read',
    '/initial/settings',
    '/initial/save',
    '/initial/restart',
    '/entries/0/op',
    '/entries/0/tick',
    '/entries/0/input',
    '/entries/1/to',
  ]
  it.each(paths)('reports the missing required key %s', (path) => {
    const file = recording() as unknown as Record<string, unknown>
    const keys = path.slice(1).split('/'),
      key = keys.pop() as string
    let obj = file
    for (const k of keys) obj = obj[k] as Record<string, unknown>
    delete obj[key]
    expect(() => validateRecording(file)).toThrow(
      expect.objectContaining({ code: 'HS6043', params: { path } }),
    )
  })
  it.each([
    ['/format', 2],
    ['/runtime', 2],
    ['/game', []],
    ['/content', []],
    ['/options', []],
    ['/initial', []],
    ['/entries', {}],
    ['/start', 1],
    ['/options/seed', -1],
    ['/options/entry', null],
    ['/options/rollback', -1],
    ['/options/stepLimit', 0],
    ['/options/dev', 1],
    ['/initial/persistent', []],
    ['/initial/read', {}],
    ['/initial/settings', []],
    ['/initial/restart', 1],
    ['/entries/0/op', 'bad'],
    ['/entries/0/tick', -1],
    ['/entries/0/input', []],
    ['/entries/1/to', -1],
    ['/entries/0/hash', 2],
  ])('reports the wrong type at %s', (path, value) => {
    const file = recording() as unknown as Record<string, unknown>
    const keys = String(path).slice(1).split('/'),
      key = keys.pop() as string
    let obj = file
    for (const k of keys) obj = obj[k] as Record<string, unknown>
    obj[key] = value
    expect(() => validateRecording(file)).toThrow(
      expect.objectContaining({ code: 'HS6043', params: { path } }),
    )
  })
  it.each(['', '/options', '/initial', '/entries/0'])('rejects unknown keys at %s', (parent) => {
    const file = recording() as unknown as Record<string, unknown>
    let obj = file
    for (const key of parent.split('/').filter(Boolean)) obj = obj[key] as Record<string, unknown>
    obj['a/b~c'] = true
    expect(() => validateRecording(file)).toThrow(
      expect.objectContaining({ code: 'HS6043', params: { path: `${parent}/a~1b~0c` } }),
    )
  })
  it('validates unknown and required game/content keys, input event shapes, JSON values and array elements', () => {
    const cases: [string, (r: Recording) => void][] = [
      [
        '/game/id',
        (r) => {
          r.game = { version: '1' } as never
        },
      ],
      [
        '/game/version',
        (r) => {
          r.game = { id: 'x' } as never
        },
      ],
      [
        '/game/extra',
        (r) => {
          r.game = { id: 'x', version: '1', extra: 1 } as never
        },
      ],
      [
        '/content/ir',
        (r) => {
          r.content = { plugins: {} } as never
        },
      ],
      [
        '/content/plugins',
        (r) => {
          r.content = { ir: 'i' } as never
        },
      ],
      [
        '/content/data',
        (r) => {
          r.content = { ir: 'i', plugins: {}, data: 1 } as never
        },
      ],
      [
        '/content/extra',
        (r) => {
          r.content = { ir: 'i', plugins: {}, extra: 1 } as never
        },
      ],
      [
        '/content/plugins/p',
        (r) => {
          r.content = { ir: 'i', plugins: { p: 1 } } as never
        },
      ],
      [
        '/initial/read/0',
        (r) => {
          r.initial.read = [1] as never
        },
      ],
      [
        '/entries/0/input/kind',
        (r) => {
          r.entries[0] = { op: 'input', tick: 0, input: {} } as never
        },
      ],
      [
        '/entries/0/input/target',
        (r) => {
          r.entries[0] = { op: 'input', tick: 0, input: { kind: 'event' } }
        },
      ],
      [
        '/initial/settings/x',
        (r) => {
          r.initial.settings.x = NaN
        },
      ],
    ]
    for (const [path, change] of cases) {
      const file = recording()
      change(file)
      expect(() => validateRecording(file)).toThrow(
        expect.objectContaining({ code: 'HS6043', params: { path } }),
      )
    }
  })
})
it('records repeated restarts from one changed result independently and runs migrations only once at load', () => {
  const old = { ...setup(), game: { id: 'g', version: '1' } }
  const save = Vm.start(old).save()
  let migrations = 0
  const opts: VmOptions = {
    ...old,
    game: { id: 'g', version: '2' },
    program: program([node('replacement', 'p.say'), end]),
    migrate(s) {
      migrations++
      return s
    },
  }
  const result = Recorder.load(opts, save)
  if (result.kind !== 'changed') throw new Error('expected changed')
  if (!result.restart) throw new Error('missing restart')
  const a = result.restart(),
    b = result.restart()
  expect(migrations).toBe(1)
  a.vm.input({ kind: 'next' })
  a.vm.advance(0)
  expect(a.recording().entries).toHaveLength(2)
  expect(b.recording().entries).toHaveLength(0)
  const recordedA = a.recording()
  b.vm.advance(5)
  expect(b.recording().entries).toHaveLength(1)
  expect(a.recording()).toEqual(recordedA)
  expect(replay(a.recording(), opts).ok).toBe(true)
  expect(replay(b.recording(), opts).ok).toBe(true)
})

it('preserves the serialized main-only save and recording from 8497ca6', () => {
  const opts = options(program([node('roll', 'p.roll'), end]), {
    'p.roll': {
      run(ctx) {
        return ctx.park(ctx.random.int(1, 6))
      },
    },
  })
  const rec = Recorder.start(opts)
  // The runtime version is pinned to the one in effect at 8497ca6, so only the format is compared.
  const bytes = [rec.vm.state, rec.vm.save(), rec.recording()].map((value) =>
    fnv1a64(JSON.stringify(value, (key, v) => (key === 'runtime' ? '0.0.0' : v))),
  )
  expect(rec.vm.state.rng).not.toHaveProperty('streams')
  expect(bytes).toEqual(['3c7cf23f68d54b75', '66d367cd18426c19', 'c52caf9e36dc593e'])
})
