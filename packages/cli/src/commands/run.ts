import path from 'node:path'
import { RuntimeError } from '@hoshigraph/core'
import { LocationError, runHeadless, runtimeOptions, writeSource } from '@hoshigraph/project'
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
import { reportRun } from './run-report'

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
          const { vm, result, diagnostics, recording, replay } = await runHeadless(
            project,
            assembled.options,
            inputs,
            options,
          )
          report.add(diagnostics)
          if (recording && options.record !== undefined) {
            const file = path
              .relative(project.location.root, path.resolve(io.cwd, String(options.record)))
              .split(path.sep)
              .join('/')
            report.add(
              await writeSource(
                project.location.root,
                file,
                `${JSON.stringify(recording, null, 2)}\n`,
              ),
            )
          }
          return reportRun(report, program, vm, result, replay)
        }
      }
    }
  } catch (error) {
    if (error instanceof LocationError) throw new UsageError(error.message)
    if (!(error instanceof RuntimeError)) throw error
    report.add([{ code: error.code, severity: 'error', message: error.message }])
  }
  return diagnosticsResult(report)
}

export async function run(io: IO, options: RunOptions): Promise<number> {
  return printResult(io, await runResult(io, options), options.json)
}
