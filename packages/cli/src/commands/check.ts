import { loadProject } from '@hoshigraph/project'
import type { IO } from '../io'
import { plural, Report, writeJson } from '../report'
import { compileAndWrite, type LockAction, lockLines } from './compile'

export async function check(
  io: IO,
  options: { json?: boolean; frozen?: boolean },
): Promise<number> {
  const loaded = await loadProject(io.cwd)
  const report = new Report(io, loaded.location?.root)
  report.add(loaded.diagnostics)
  let locks: LockAction[] = []
  if (loaded.project) {
    const compiled = await compileAndWrite(loaded.project, report, options)
    report.add([...compiled.diagnostics, ...compiled.writes])
    locks = compiled.locks
  }
  if (options.json) writeJson(io, { ok: report.ok, diagnostics: await report.json(), locks })
  else {
    const files = loaded.project ? ` in ${plural(loaded.project.files.scripts.length, 'file')}` : ''
    const written = options.frozen ? '' : lockLines(report, locks)
    const counts = report.counts()
    io.stdout.write(
      `${await report.human()}${written}${counts ? `${counts}${files}` : report.paint('green', `No problems${files}`)}\n`,
    )
  }
  return report.ok ? 0 : 1
}
