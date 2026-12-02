import { fileURLToPath } from 'node:url'
import type { Answer } from '@hoshigraph/core'
import { drive, Recorder, replay, roundTrip, scripted } from '@hoshigraph/core'
import { expect, it } from 'vitest'
import { enumerateRoutes } from './headless-test-support'
import { compileProject, loadProject } from './project'
import { runtimeOptions } from './run'

async function fixture() {
  const loaded = await loadProject(
    fileURLToPath(new URL('./__fixtures__/projects/01-galgame', import.meta.url)),
  )
  expect(loaded.diagnostics).toEqual([])
  if (!loaded.project) throw new Error('project not loaded')
  const compiled = await compileProject(loaded.project)
  const program = compiled.compile?.program
  if (!program) throw new Error('not compiled')
  const project = loaded.project
  return async () => {
    const assembled = await runtimeOptions(project, program)
    expect(assembled.diagnostics).toEqual([])
    if (!assembled.options) throw new Error('not assembled')
    return { ...assembled.options, seed: 42, dev: true }
  }
}
it('enumerates all 30 fixture 01 routes depth first including the original 21, replays each fresh recording twice and resumes identically at every prompt', async () => {
  const fresh = await fixture(),
    opts = await fresh(),
    routes = enumerateRoutes(opts)
  // umbrella splits rain into 3 or 2 options; each has 2 routes to the gate,
  // then belief / disbelief / timeout: (3 + 2) × 2 × 3 = 30.
  expect(routes).toHaveLength(30)
  expect(new Set(routes.flatMap((r) => r.endings))).toEqual(new Set(['good', 'normal', 'bad']))
  const legacy: number[][] = []
  for (const umbrella of [0, 1])
    for (const route of [0, 1])
      for (const answer of [0, 1])
        for (let rain = 0; rain < (umbrella === 0 ? 3 : 2); rain++)
          legacy.push([umbrella, route, answer, rain])
  legacy.push([0, 0, -1, 0])
  expect(legacy).toHaveLength(21)
  const keys = new Set(routes.map((r) => JSON.stringify(r.answers)))
  for (const path of legacy)
    expect(
      keys.has(JSON.stringify(path.map((n) => (n === -1 ? { wait: 'next' } : { option: n })))),
    ).toBe(true)
  for (const route of routes) {
    const a = replay(route.recording, await fresh()),
      b = replay(route.recording, await fresh())
    expect(a.ok, JSON.stringify(a.divergence)).toBe(true)
    expect(a.applied).toBe(route.recording.entries.length)
    expect(b.ok).toBe(true)
    expect(a.vm?.state).toEqual(b.vm?.state)
    expect(a.vm?.status).toBe('ended')
    const report = roundTrip(await fresh(), route.answers)
    expect(report, JSON.stringify(route.answers)).toMatchObject({ ok: true, failures: [] })
  }
}, 30000)
it('rolls back twice and forward once at the third decision, reaches an ending via the other option and replays the recording', async () => {
  const fresh = await fixture(),
    rec = Recorder.start(await fresh()),
    vm = rec.vm
  const first: Answer[] = [{ option: 0 }, { option: 0 }]
  const paused = drive(vm, scripted(first))
  expect(paused).toMatchObject({
    outcome: 'stopped',
    site: { label: 'walk_home', prompt: { kind: 'choice' } },
  })
  expect(vm.rollback()).toBe(true)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollforward()).toBe(true)
  const finished = drive(vm, scripted([{ option: 1 }, { option: 0 }]))
  expect(finished.outcome).toBe('ended')
  const recording = rec.recording()
  expect(recording.entries.filter((e) => e.op === 'rollback')).toHaveLength(2)
  expect(recording.entries.filter((e) => e.op === 'rollforward')).toHaveLength(1)
  const replayed = replay(recording, await fresh())
  expect(replayed.ok).toBe(true)
  expect(replayed.applied).toBe(recording.entries.length)
  expect(replayed.vm?.state).toEqual(vm.state)
})
