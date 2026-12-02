import { updateAgents } from '@hoshigraph/project'
import type { IO } from '../io'
import { type CommandResult, loadProjectReport, plural, printResult } from '../report'
import { compileAndWrite, type LockAction, lockLines } from './compile'

export async function checkResult(
  io: IO,
  options: { frozen?: boolean } = {},
): Promise<CommandResult> {
  const { project, report } = await loadProjectReport(io)
  let locks: LockAction[] = []
  if (project) {
    if (report.ok && !project.env.registry.problems.length)
      report.add(await updateAgents(project, 'check'))
    const compiled = await compileAndWrite(project, report, options)
    report.add([...compiled.diagnostics, ...compiled.writes])
    locks = compiled.locks
  }
  return {
    output: { ok: report.ok, diagnostics: await report.json(), locks },
    human: async () => {
      const files = project ? ` in ${plural(project.files.scripts.length, 'file')}` : ''
      const written = options.frozen ? '' : lockLines(report, locks)
      const counts = report.counts()
      return `${await report.human()}${written}${counts ? `${counts}${files}` : report.paint('green', `No problems${files}`)}\n`
    },
  }
}

export async function check(
  io: IO,
  options: { json?: boolean; frozen?: boolean },
): Promise<number> {
  return printResult(io, await checkResult(io, options), options.json)
}
