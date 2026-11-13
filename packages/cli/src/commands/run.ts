import path from 'node:path'
import { drive, Recorder, RuntimeError, replay, scripted, Vm } from '@hoshigraph/core'
import { loadProject, runtimeOptions, writeSource } from '@hoshigraph/project'
import { type IO, UsageError } from '../io'
import { Report, writeJson } from '../report'
import { compileAndWrite } from './compile'
import { type RunOptions, runInputs } from './run-options'
import { type RunResult, reportRun } from './run-report'

export async function run(io: IO, options: RunOptions): Promise<number> {
  let report = new Report(io)
  try {
    const inputs = await runInputs(io.cwd, options)
    const loaded = await loadProject(io.cwd)
    report = new Report(io, loaded.location?.root)
    report.add(loaded.diagnostics)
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
            return reportRun(io, report, program, vm, result, options.json ?? false, verification)
          }
          const vmOptions = {
            ...assembled.options,
            seed: inputs.seed,
            ...(options.from === undefined ? {} : { entry: options.from }),
          }
          const recorder = options.record === undefined ? undefined : Recorder.start(vmOptions)
          const vm = recorder?.vm ?? Vm.start(vmOptions)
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
          return reportRun(io, report, program, vm, result, options.json ?? false)
        }
      }
    }
  } catch (error) {
    if (!(error instanceof RuntimeError)) throw error
    report.add([{ code: error.code, severity: 'error', message: error.message }])
  }
  if (options.json) writeJson(io, { ok: report.ok, diagnostics: await report.json() })
  else io.stdout.write(await report.human())
  return report.ok ? 0 : 1
}
