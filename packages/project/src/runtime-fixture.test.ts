import { fileURLToPath } from 'node:url'
import { createPluginHost, type EffectRecord, Vm, type VmLogEntry } from '@hoshigraph/core'
import audio from '@hoshigraph/plugin-std-audio'
import stage from '@hoshigraph/plugin-std-stage'
import vn from '@hoshigraph/plugin-std-vn'
import type { IRNode, IRProgram } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { enumerateRoutes } from './headless-test-support'
import { compileProject, loadProject } from './project'
import { runtimeOptions } from './run'

function nodes(program: IRProgram): Map<string, IRNode> {
  const result = new Map<string, IRNode>()
  function walk(value: unknown): void {
    if (value === null || typeof value !== 'object') return
    if ('id' in value && 'op' in value) result.set(String(value.id), value as IRNode)
    for (const child of Object.values(value)) walk(child)
  }
  walk(program.labels)
  return result
}
function parked(vm: Vm, index: Map<string, IRNode>) {
  const frame = vm.state.fibers.find((f) => f.id === vm.state.foreground.at(-1))?.frames.at(-1)
  const act = frame?.path.at(-1)
  return { frame, act, node: act ? index.get(act.node) : undefined }
}

it('matches state, effects and logs at every step across host-loaded and manually registered official plugins on all fixture 01 choice paths and the walk_home timeout', async () => {
  const loaded = await loadProject(
    fileURLToPath(new URL('./__fixtures__/projects/01-galgame', import.meta.url)),
  )
  expect(loaded.diagnostics).toEqual([])
  if (!loaded.project) throw new Error('project not loaded')
  const compiled = await compileProject(loaded.project)
  expect(compiled.diagnostics).toEqual([])
  expect(compiled.compile?.diagnostics).toEqual([])
  const program = compiled.compile?.program
  if (!program) throw new Error('fixture did not compile')
  const assembled = await runtimeOptions(loaded.project, program)
  expect(assembled.diagnostics).toEqual([])
  if (!assembled.options) throw new Error('runtime not assembled')
  const index = nodes(program)
  const paths = enumerateRoutes({ ...assembled.options, seed: 42, dev: true }).map((route) =>
    route.answers.map((answer) => ('option' in answer ? answer.option : -1)),
  )
  const endings = new Set<string>()
  for (const choices of paths) {
    const effects: EffectRecord[][] = [[], []]
    const logs: VmLogEntry[][] = [[], []]
    const hosts = [0, 1].map((i) => ({
      effect: (e: EffectRecord) => effects[i]?.push(e),
      log: (e: VmLogEntry) => logs[i]?.push(e),
    }))
    const vm = Vm.start({ ...assembled.options, seed: 42, dev: true, host: hosts[0] })
    const manual = createPluginHost()
    expect(manual.register(stage, { version: '0.0.0', provides: ['stage'] }).ok).toBe(true)
    expect(manual.register(vn, { version: '0.0.0', optionalDependsOn: ['stage'] }).ok).toBe(true)
    expect(manual.register(audio, { version: '0.0.0' }).ok).toBe(true)
    const runtime = manual.runtime()
    const baseline = Vm.start({
      ...assembled.options,
      commands: runtime.commands,
      functions: runtime.functions,
      slices: runtime.slices,
      seed: 42,
      dev: true,
      host: hosts[1],
    })
    function same(): void {
      expect(vm.diagnostic).toBeUndefined()
      expect(baseline.diagnostic).toBeUndefined()
      expect(vm.save().state).toEqual(baseline.save().state)
      expect(vm.persistent).toEqual(baseline.persistent)
      expect(vm.prompt()).toEqual(baseline.prompt())
      expect(effects[0]).toEqual(effects[1])
      expect(logs[0]).toEqual(logs[1])
    }
    same()
    let choice = 0
    for (let step = 0; vm.status === 'running' && step < 200; step++) {
      const site = parked(vm, index)
      if (site.act?.wait?.kind === 'delay') {
        const next = Math.min(...vm.state.timers.map((t) => t.at))
        const elapsed = next - vm.state.clock.tick
        vm.advance(elapsed)
        baseline.advance(elapsed)
      } else if (site.node?.op === 'vn.choice' && site.act?.wait?.kind === 'park') {
        const selection = choices[choice++]
        expect(selection).toBeDefined()
        if (selection === -1) {
          expect(site.frame?.label).toBe('walk_home')
          vm.advance(6000)
          baseline.advance(6000)
        } else {
          for (const current of [vm, baseline]) {
            const input = current.prompt()?.prompt?.options?.[selection ?? 0]?.input
            if (!input) throw new Error('Missing choice input')
            current.input(input)
            current.advance(0)
          }
        }
      } else {
        for (const current of [vm, baseline]) {
          const input = current.prompt()?.prompt?.default
          if (!input) throw new Error('Missing default input')
          current.input(input)
          current.advance(0)
        }
      }
      same()
    }
    expect(vm.status).toBe('ended')
    expect(choice).toBe(4)
    expect(Object.keys(vm.persistent.vars.endings ?? {})).toHaveLength(1)
    for (const ending of Object.keys(vm.persistent.vars.endings ?? {})) endings.add(ending)
  }
  expect(paths).toHaveLength(30)
  expect([...endings].sort()).toEqual(['bad', 'good', 'normal'])
})
