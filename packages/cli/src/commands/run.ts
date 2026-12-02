import path from 'node:path'
import {
  applyPreset,
  drive,
  jumpState,
  Recorder,
  RuntimeError,
  replay,
  scripted,
  Vm,
  type VmOptions,
} from '@hoshigraph/core'
import { readPreset, runtimeOptions, writeSource } from '@hoshigraph/project'
import { type IO, UsageError } from '../io'
import {
  type CommandResult,
  diagnosticsResult,
  loadProjectReport,
  printResult,
  Report,
} from '../report'
import { compileAndWrite } from './compile'
import { type RunOptions, runInputs } from './run-options'
import { type RunResult, reportRun } from './run-report'

export async function runResult(io: IO, options: RunOptions): Promise<CommandResult> {
  let report = new Report(io)
  try {
    const inputs = await runInputs(io.cwd, options)
    const loaded = await loadProjectReport(io)
    report = loaded.report
    const project = loaded.project
    if (project) {
      const compiled = await compileAndWrite(project, report, options)
      report.add([...compiled.diagnostics, ...compiled.writes])
      const program = compiled.compile?.program
      if (program && report.ok) {
        if (options.from !== undefined) {
          const label = Object.hasOwn(program.labels, options.from)
            ? program.labels[options.from]
            : undefined
          if (!label || label.params.length)
            throw new UsageError(
              `--from requires an existing label without parameters: ${options.from}`,
            )
        }
        const assembled = await runtimeOptions(project, program)
        report.add(assembled.diagnostics)
        if (assembled.options && report.ok) {
          if ('recording' in inputs) {
            const { vm, ok: _ok, ...verification } = replay(inputs.recording, assembled.options)
            const result: RunResult = {
              outcome: verification.divergence
                ? 'diverged'
                : vm?.status === 'ended'
                  ? 'ended'
                  : vm?.status === 'halted'
                    ? 'halted'
                    : 'stopped',
              tick: vm?.state.clock.tick ?? verification.divergence?.tick ?? 0,
              transcript: [],
              ...(vm?.status === 'ended' ? { ending: vm.state.ended?.ending ?? null } : {}),
              ...(vm?.diagnostic ? { diagnostic: vm.diagnostic } : {}),
            }
            return reportRun(report, program, vm, result, verification)
          }
          const { vm, recorder } = await startRun(
            project.location.root,
            { ...assembled.options, seed: inputs.seed },
            options,
          )
          const result = drive(vm, scripted(inputs.answers))
          if (recorder && options.record !== undefined) {
            const file = path
              .relative(project.location.root, path.resolve(io.cwd, String(options.record)))
              .split(path.sep)
              .join('/')
            report.add(
              await writeSource(
                project.location.root,
                file,
                `${JSON.stringify(recorder.recording(), null, 2)}\n`,
              ),
            )
          }
          return reportRun(report, program, vm, result)
        }
      }
    }
  } catch (error) {
    if (!(error instanceof RuntimeError)) throw error
    report.add([{ code: error.code, severity: 'error', message: error.message }])
  }
  return diagnosticsResult(report)
}

async function startRun(
  root: string,
  base: VmOptions,
  options: RunOptions,
): Promise<{ vm: Vm; recorder?: Recorder }> {
  if (options.preset === undefined) {
    const vmOptions = { ...base, entry: options.from ?? base.entry }
    const recorder = options.record === undefined ? undefined : Recorder.start(vmOptions)
    return { vm: recorder?.vm ?? Vm.start(vmOptions), recorder }
  }
  try {
    const applied = applyPreset(base, await readPreset(root, options.preset))
    const save =
      options.from === undefined
        ? applied.save
        : jumpState(base.program, applied.save, options.from)
    const vmOptions = { ...base, persistent: applied.persistent }
    const loaded =
      options.record === undefined ? Vm.load(vmOptions, save) : Recorder.load(vmOptions, save)
    if (loaded.kind !== 'resumed') throw new Error('Unable to resume the preset save')
    return 'recorder' in loaded
      ? { vm: loaded.recorder.vm, recorder: loaded.recorder }
      : { vm: loaded.vm }
  } catch (error) {
    throw new UsageError(
      `Cannot apply preset ${options.preset}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

export async function run(io: IO, options: RunOptions): Promise<number> {
  return printResult(io, await runResult(io, options), options.json)
}
