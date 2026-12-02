import { updateAgents } from '@hoshigraph/project'
import { type IO, UsageError } from '../io'
import { loadProjectReport, type Report, writeJson } from '../report'

export async function syncAgents(io: IO): Promise<Report> {
  const { project, report } = await loadProjectReport(io)
  if (project) {
    report.add(project.env.registry.problems.map((p) => ({ ...p, severity: 'error' as const })))
    if (report.ok) report.add(await updateAgents(project, 'sync'))
  }
  return report
}

export async function agents(io: IO, action: string, json: boolean): Promise<number> {
  if (action !== 'sync') throw new UsageError('Expected agents sync')
  const report = await syncAgents(io)
  if (json) writeJson(io, { ok: report.ok, diagnostics: await report.json() })
  else
    io.stdout.write(
      (await report.human()) + (report.ok ? 'Agent instructions synchronized.\n' : ''),
    )
  return report.ok ? 0 : 1
}
