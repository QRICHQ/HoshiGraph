import {
  type Answer,
  type DriveResult,
  drive,
  type Recording,
  type ReplayResult,
  scripted,
  startReplay,
  type Vm,
} from '@hoshigraph/core'
import { createLayoutInspector } from './layout'
import type { RuntimeOptions } from './run'
import { startRun } from './start-run'
import type { Project, ProjectDiagnostic } from './types'

interface HeadlessResult {
  vm: Vm | null
  result: Omit<DriveResult, 'outcome'> & { outcome: DriveResult['outcome'] | 'diverged' }
  diagnostics: ProjectDiagnostic[]
  recording?: Recording
  replay?: Omit<ReplayResult, 'vm' | 'ok'>
}
export async function runHeadless(
  project: Project,
  base: RuntimeOptions,
  inputs: { seed: number; answers: Answer[]; recording?: unknown },
  options: Parameters<typeof startRun>[2],
): Promise<HeadlessResult> {
  const inspector =
    project.config.lint.severity?.HS4105 === 'off'
      ? undefined
      : await createLayoutInspector(project)
  const diagnostics: ProjectDiagnostic[] = []
  function inspectStop(vm: Vm | null) {
    if (!inspector || !vm) return
    const site = vm.waiting()
    if (site?.wait === 'park' && site.node && base.commands[site.node.op]?.foreground)
      diagnostics.push(...inspector.inspect(vm, base.program, site.node.src).diagnostics)
  }
  if ('recording' in inputs) {
    const cursor = startReplay(inputs.recording, base)
    while (cursor.step()) inspectStop(cursor.vm)
    const { vm, ok: _ok, ...replay } = cursor.result()
    const result: HeadlessResult['result'] = {
      outcome: replay.divergence
        ? 'diverged'
        : vm?.status === 'ended'
          ? 'ended'
          : vm?.status === 'halted'
            ? 'halted'
            : 'stopped',
      tick: vm?.state.clock.tick ?? replay.divergence?.tick ?? 0,
      transcript: [],
      ...(vm?.status === 'ended' ? { ending: vm.state.ended?.ending ?? null } : {}),
      ...(vm?.diagnostic ? { diagnostic: vm.diagnostic } : {}),
    }
    return { vm, result, diagnostics, replay }
  }
  const { vm, recorder } = await startRun(
    project.location.root,
    { ...base, seed: inputs.seed },
    options,
  )
  const driver = scripted(inputs.answers)
  const result = drive(vm, (site, info) => {
    inspectStop(vm)
    return driver(site, info)
  })
  return { vm, result, diagnostics, recording: recorder?.recording() }
}
