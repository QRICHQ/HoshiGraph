import {
  type Answer,
  type DeviceId,
  drive,
  executionWhere,
  type Recording,
  replayTo,
  type SaveData,
  scripted,
  startReplay,
  type Vm,
} from '@hoshigraph/core'
import { type IRProgram, LineIndex, type SrcRef } from '@hoshigraph/script'
import { createLayoutInspector, type Layout } from './layout'
import { compileProject } from './project'
import { runtimeOptions } from './run'
import { readSource } from './source'
import { LocationError, startRun } from './start-run'
import type { Project, ProjectDiagnostic } from './types'

export { LocationError } from './start-run'

interface LocateOptions {
  at?: { label: string; line?: number }
  preset?: string
  answers?: Answer[]
  seed?: number
  recording?: Recording
  device?: DeviceId
  tick?: number
}

export async function locate(
  project: Project,
  options: LocateOptions,
  compiled?: IRProgram,
): Promise<{
  vm: Vm
  save: SaveData
  stop: { label: string; at: { line: number; file: string }; tick: number }
  diagnostics: ProjectDiagnostic[]
  replayTick?: number
  layout: Layout
}> {
  const program = compiled ?? (await compileProject(project)).compile?.program
  if (!program) throw new LocationError('Cannot locate a stop in an uncompiled project')
  const assembled = await runtimeOptions(project, program)
  if (!assembled.options)
    throw new LocationError(assembled.diagnostics.map((d) => d.message).join('\n'))
  const indexes = new Map(
    await Promise.all(
      program.files.map(async (file) => {
        const source = await readSource(project.location.root, file)
        if (source.text === undefined) throw new LocationError(`Cannot read ${file}`)
        return [file, new LineIndex(source.text)] as const
      }),
    ),
  )
  function position(src: SrcRef) {
    const file = program?.files[src.f] ?? ''
    return { file, line: (indexes.get(file)?.positionAt(src.s).line ?? 0) + 1 }
  }
  let replayTick: number | undefined
  let vm: Vm
  let label = options.at?.label ?? project.config.entry
  let last: SrcRef | undefined
  if (options.recording !== undefined) {
    if (options.at || options.preset !== undefined || options.answers?.length)
      throw new LocationError('A recording cannot be combined with --at, --preset or answers')
    const cursor = startReplay(options.recording, assembled.options)
    replayTick = options.tick
    label = options.recording.options.entry
    try {
      replayTo(cursor, replayTick, () => {
        const waiting = cursor.vm?.waiting()
        if (waiting?.wait === 'park' && waiting.node) {
          last = waiting.node.src
          label = waiting.label
        }
      })
    } catch (error) {
      if (error instanceof RangeError) throw new LocationError(error.message)
      throw error
    }
    const divergence = cursor.result().divergence
    if (divergence || !cursor.vm)
      throw new LocationError(`Recording diverged: ${JSON.stringify(divergence)}`)
    vm = cursor.vm
    const frame = executionWhere(program, vm.save())
      .fibers.find((f) => f.kind === 'main')
      ?.frames.at(-1)
    if (frame) label = frame.label
    const site = vm.waiting()
    if (site?.node) last = site.node.src
    else if (frame) {
      const source = frame.path.at(-1)?.source ?? frame.source
      last = { f: program.files.indexOf(source.file), s: source.offset, e: source.offset }
    }
  } else {
    if (options.tick !== undefined) throw new LocationError('--tick requires a recording')
    if (
      options.at?.line !== undefined &&
      (!Number.isSafeInteger(options.at.line) || options.at.line < 1)
    )
      throw new LocationError('Expected a positive line number')
    if (
      options.at &&
      (!Object.hasOwn(program.labels, label) || program.labels[label]?.params.length)
    )
      throw new LocationError(`--at requires an existing label without parameters: ${label}`)
    const started = await startRun(
      project.location.root,
      { ...assembled.options, seed: options.seed ?? 0 },
      { from: options.at?.label, preset: options.preset },
    )
    vm = started.vm
    const initial = program.labels[started.entry]?.src
    last = initial
    const targetFile = initial && program.files[initial.f]
    const target = options.at?.line ? `${started.entry}:${options.at.line}` : started.entry
    const driver = scripted(options.answers ?? [])
    let arrived = false
    const result = drive(vm, (site, info) => {
      const src = vm.waiting()?.node?.src
      if (!src) throw new LocationError('Missing source for prompt')
      last = src
      const at = position(src)
      if (at.file === targetFile && at.line >= (options.at?.line ?? 1)) {
        label = site.label
        arrived = true
        return null
      }
      const answer = driver(site, info)
      if (!answer)
        throw new LocationError(
          `Decision at ${at.file}:${at.line} needs --choices or an answer list to reach ${target}`,
        )
      return answer
    })
    if (!arrived) {
      const at = last && position(last)
      throw new LocationError(
        `VM ${result.reason ?? result.outcome} at ${at?.file}:${at?.line} before reaching ${target}`,
      )
    }
  }
  last ??= program.labels[label]?.src
  if (!last) throw new LocationError('Missing source position for capture')
  const inspector = await createLayoutInspector(project, options.device)
  const { layout, diagnostics } = inspector.inspect(vm, program, last)
  return {
    save: vm.save() as SaveData,
    stop: { label, at: position(last), tick: vm.state.clock.tick },
    vm,
    diagnostics,
    replayTick,
    layout,
  }
}
