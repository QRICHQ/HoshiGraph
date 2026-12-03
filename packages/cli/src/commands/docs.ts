import { commandIdentity, projectCatalog } from '@hoshigraph/project'
import { type IO, UsageError } from '../io'
import { type CommandResult, diagnosticsResult, loadProjectReport, printResult } from '../report'

export async function docsResult(io: IO, name?: string): Promise<CommandResult> {
  const { project, report } = await loadProjectReport(io)
  const result = await diagnosticsResult(report)
  if (!project || !report.ok) return result
  const catalog = projectCatalog(project)
  if (name === undefined)
    return {
      output: { ...result.output, ...catalog },
      human: async () =>
        (await report.human()) +
        catalog.commands.map((c) => `@${c.short}  ${c.name}  ${c.description ?? ''}\n`).join('') +
        catalog.functions
          .map((f) => `${f.name}  ${f.minArgs}..${f.maxArgs ?? 'many'}  ${f.effect}\n`)
          .join(''),
    }
  // Accept the name as written in scripts, e.g. `@camera`.
  const candidates = project.env.registry.commands.get(name.replace(/^@/, '')) ?? []
  const selected = candidates[0]
  if (candidates.length !== 1 || !selected) {
    const names = (candidates.length ? candidates : catalog.commands).map((c) => c.name).join(', ')
    throw new UsageError(
      `${candidates.length ? 'Ambiguous' : 'Unknown'} command ${name}; candidates: ${names || '(none)'}`,
    )
  }
  const { schema } = selected
  const command = { ...commandIdentity(selected), schema }
  return {
    output: { ...result.output, command },
    human: async () => {
      const args = Object.entries(schema.args ?? {})
        .map(([key, value]) => `  ${key}  ${JSON.stringify(value)}`)
        .join('\n')
      return `${await report.human()}@${command.short}  ${command.name}\n${schema.ai?.description ?? ''}\nArguments:\n${args || '  (none)'}\nBody: ${schema.body ?? 'none'}\nEvents: ${JSON.stringify(schema.events ?? {})}\n${(schema.ai?.pitfalls ?? []).map((p) => `Pitfall: ${p}\n`).join('')}`
    },
  }
}
export async function docs(
  io: IO,
  name: string | undefined,
  options: { json?: boolean },
): Promise<number> {
  return printResult(io, await docsResult(io, name), options.json)
}
