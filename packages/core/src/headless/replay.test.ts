import { expect, it } from 'vitest'
import type { Recording, VmOptions } from '../index'
import { Recorder, replay, replayTo, startReplay, Vm } from '../index'
import { end, node, options, program, set } from '../vm/test-support'

function setup(): VmOptions {
  return options(
    program([node('one', 'p.say'), node('two', 'p.say'), node('three', 'p.say'), end]),
    {
      'p.say': {
        foreground: true,
        run: (ctx) => ctx.park(null),
        wake(ctx, _data, signal) {
          if (signal.kind === 'input' && signal.input.kind === 'bad') throw new Error('bad input')
          if (signal.kind === 'input' && signal.input.kind === 'random')
            ctx.update('vars', (vars) => {
              vars.n = ctx.random.int(0, 9999)
            })
          return ctx.done()
        },
        prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
      },
    },
  )
}
function step(vm: Vm, kind = 'next') {
  vm.input({ kind })
  vm.advance(0)
}
function file(): Recording {
  const rec = Recorder.start(setup())
  step(rec.vm)
  return rec.recording()
}

it('replays the same recording identically twice with applied equal to the entry count', () => {
  const r = file(),
    a = replay(r, setup()),
    b = replay(r, setup())
  expect(a.ok).toBe(true)
  expect(a.applied).toBe(r.entries.length)
  expect(a.vm?.save()).toEqual(b.vm?.save())
})
it('locates hash/tick/op divergence by entry and skips hash comparison for entries without a hash', () => {
  const r = file()
  const entry = r.entries[1]
  if (!entry) throw new Error('missing entry')
  entry.hash = 'wrong'
  expect(replay(r, setup()).divergence).toMatchObject({
    entry: 1,
    reason: 'hash',
    expected: 'wrong',
  })
  delete entry.hash
  expect(replay(r, setup()).ok).toBe(true)
  entry.tick = 1
  if (entry.op === 'advance') entry.to = 1
  expect(replay(r, setup()).divergence).toMatchObject({ entry: 1, reason: 'tick' })
  r.entries = [{ op: 'rollback', tick: 0 }]
  expect(replay(r, setup()).divergence).toMatchObject({ entry: 0, reason: 'op' })
})
it('detects seed divergence at start via rng.seed and replays random scripts deterministically', () => {
  const rec = Recorder.start(setup())
  step(rec.vm, 'random')
  expect(replay(rec.recording(), setup()).ok).toBe(true)
  const r = rec.recording()
  r.options.seed++
  expect(replay(r, setup()).divergence).toMatchObject({ entry: -1, reason: 'hash' })
  // When the changed initial state is explicitly accepted, random execution diverges too.
  const other = Recorder.start({ ...setup(), seed: r.options.seed })
  r.start = other.recording().start
  delete r.entries[0]?.hash // queued input also hashes the seed
  expect(replay(r, setup()).divergence).toMatchObject({ entry: 1, reason: 'hash' })
})
it('flags content and runtime changes while continuing replay and reports HS6040 for a different game', () => {
  const rec = Recorder.start({
    ...setup(),
    game: { id: 'a', version: '1' },
    content: { ir: 'one', plugins: {} },
  })
  step(rec.vm)
  const r = rec.recording()
  r.runtime = 'old'
  const result = replay(r, { ...setup(), content: { ir: 'two', data: 'data', plugins: {} } })
  expect(result).toMatchObject({ ok: true, contentChanged: true, runtimeChanged: true })
  expect(replay(r, setup()).contentChanged).toBeNull()
  expect(() => replay(r, { ...setup(), game: { id: 'b', version: '1' } })).toThrow(
    expect.objectContaining({ code: 'HS6040' }),
  )
})
it('returns -1/load on a load mismatch with a null VM when none exists and never creates a replacement', () => {
  const opts = setup(),
    save = Vm.start(opts).save(),
    rec = Recorder.load(opts, save)
  if (rec.kind !== 'resumed') throw new Error('expected resumed')
  const r = rec.recorder.recording()
  const changed = { ...opts, program: program([node('replacement', 'p.say'), end]) }
  expect(replay(r, changed)).toMatchObject({
    ok: false,
    vm: null,
    divergence: { entry: -1, reason: 'load' },
  })
  r.initial.restart = true
  expect(replay(r, opts)).toMatchObject({ ok: false, divergence: { entry: -1, reason: 'load' } })
  expect(replay(r, opts).vm).toBeInstanceOf(Vm)
  const removed = { ...opts, program: { ...opts.program, labels: {} } }
  expect(replay(r, removed)).toMatchObject({ vm: null, divergence: { entry: -1, reason: 'load' } })
  r.initial.save = {} as never
  expect(() => replay(r, opts)).toThrow(expect.objectContaining({ code: 'HS6039' }))
})
it('replays repeated rollbacks and rollforwards, branching that clears the future and rollback after an error', () => {
  const rec = Recorder.start(setup()),
    vm = rec.vm
  step(vm)
  step(vm)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollforward()).toBe(true)
  step(vm, 'other')
  expect(vm.rollforward()).toBe(false)
  step(vm, 'bad')
  expect(vm.status).toBe('halted')
  expect(vm.rollback()).toBe(true)
  step(vm)
  step(vm)
  const r = rec.recording(),
    result = replay(r, setup())
  expect(result.ok).toBe(true)
  expect(result.applied).toBe(r.entries.length)
  expect(result.vm?.state).toEqual(vm.state)
})
it('records and replays JSON argument diagnostics for a function without maxArgs', () => {
  const opts = options(
    program([set('bad', 'value', { call: 'p.fn', args: [] }), end]),
    {},
    {
      functions: { 'p.fn': { minArgs: 1, effect: 'read', call: () => null } },
    },
  )
  const rec = Recorder.start(opts)
  expect(rec.vm.status).toBe('halted')
  expect(rec.vm.diagnostic).toMatchObject({
    code: 'HS6009',
    params: { name: 'p.fn', min: 1, actual: 0 },
  })
  expect(rec.vm.diagnostic?.params).not.toHaveProperty('max')
  expect(replay(rec.recording(), opts).ok).toBe(true)
})

it('character content identifiers survive save and recording validation and detect changes', () => {
  const opts = { ...setup(), content: { ir: 'ir', characters: 'characters-v1', plugins: {} } }
  const recorder = Recorder.start(opts)
  expect(Vm.load(opts, recorder.vm.save()).kind).toBe('resumed')
  expect(replay(recorder.recording(), opts)).toMatchObject({ ok: true, contentChanged: false })
  const changed = { ...opts, content: { ...opts.content, characters: 'characters-v2' } }
  expect(replay(recorder.recording(), changed)).toMatchObject({ ok: true, contentChanged: true })
  expect(Vm.load(changed, recorder.vm.save()).report.contentChanged).toBe(true)
  const save = recorder.vm.save()
  expect(() =>
    Vm.load(opts, { ...save, content: { ...save.content, characters: 42 } } as never),
  ).toThrow()
  const recording = recorder.recording()
  expect(() =>
    replay({ ...recording, content: { ...recording.content, characters: 42 } }, opts),
  ).toThrow()
  expect(replay(Recorder.start(setup()).recording(), setup()).ok).toBe(true)
})

it('records one multi-step rollback and replays both new and legacy single-step entries', () => {
  const rec = Recorder.start(setup())
  step(rec.vm)
  step(rec.vm)
  expect(rec.vm.rollback(2)).toBe(true)
  const r = rec.recording()
  expect(r.entries.at(-1)).toEqual({ op: 'rollback', tick: 0, steps: 2, hash: expect.any(String) })
  expect(replay(r, setup()).ok).toBe(true)
  rec.vm.rollforward()
  expect(rec.vm.rollback()).toBe(true)
  expect(rec.recording().entries.at(-1)).not.toHaveProperty('steps')
  expect(replay(rec.recording(), setup()).ok).toBe(true)
  for (const steps of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = structuredClone(r)
    Object.assign(invalid.entries.at(-1) ?? {}, { steps })
    expect(() => replay(invalid, setup())).toThrow(expect.objectContaining({ code: 'HS6043' }))
  }
})

it.each([
  [undefined, undefined, false],
  [undefined, 'new', false],
  ['old', undefined, false],
  ['old', 'old', false],
  ['old', 'new', true],
] as const)(
  'compares optional logic versions %s and %s on load and replay',
  (saved, current, changed) => {
    const opts = (logic?: string) => ({
      ...setup(),
      game: { id: 'g', version: '1' },
      content: { ir: 'ir', plugins: {}, ...(logic === undefined ? {} : { logic }) },
      migrate: () => {
        throw new Error('Unexpected migration')
      },
    })
    const rec = Recorder.start(opts(saved))
    expect(Vm.load(opts(current), rec.vm.save())).toMatchObject({
      kind: 'resumed',
      report: { contentChanged: changed, migrated: null },
    })
    expect(replay(rec.recording(), opts(current))).toMatchObject({
      ok: true,
      contentChanged: changed,
    })
  },
)

it('steps creation and entries, including partial advances before resuming verification', () => {
  const recorder = Recorder.start(setup())
  step(recorder.vm)
  recorder.vm.advance(25)
  const recording = recorder.recording(),
    cursor = startReplay(recording, setup())
  expect(cursor.vm).toBeNull()
  const seen: number[] = []
  expect(() => replayTo(cursor, -1)).toThrow(RangeError)
  expect(() => replayTo(cursor, 26)).toThrow(RangeError)
  replayTo(cursor, 10, () => seen.push(cursor.vm?.state.clock.tick ?? -1))
  expect(seen.at(-1)).toBe(10)
  replayTo(cursor, 25, () => seen.push(cursor.vm?.state.clock.tick ?? -1))
  expect(seen.length).toBe(recording.entries.length + 2)
  expect(cursor.step()).toBe(false)
  expect(cursor.result()).toMatchObject({ ok: true, applied: recording.entries.length })
  expect(cursor.vm?.save()).toEqual(replay(recording, setup()).vm?.save())
})

it('stops on arrival before same-tick entries, including at the explicit end tick', () => {
  const recorder = Recorder.start(setup())
  recorder.vm.advance(1000)
  step(recorder.vm)
  step(recorder.vm)
  const cursor = startReplay(recorder.recording(), setup())
  replayTo(cursor, 1000)
  expect(cursor.vm?.prompt()?.node.id).toBe('one')
  expect(() => replayTo(cursor, 999)).toThrow(RangeError)
  expect(cursor.vm?.state.clock.tick).toBe(1000)
  replayTo(cursor)
  expect(cursor.vm?.prompt()?.node.id).toBe('three')
  expect(cursor.result().ok).toBe(true)
})
