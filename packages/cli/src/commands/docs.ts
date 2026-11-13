import { loadProject } from '@hoshigraph/project'
import type { Registered } from '@hoshigraph/script'
import { type IO, UsageError } from '../io'
import { Report, writeJson } from '../report'

function entries<T>(registry: ReadonlyMap<string, readonly Registered<T>[]>): Registered<T>[] {
  return [...registry]
    .flatMap(([key, values]) => values.filter((v) => v.name === key))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}
function identity(entry: Registered<unknown>) {
  return {
    name: entry.name,
    short: entry.name.slice(entry.plugin.length + 1),
    plugin: entry.plugin,
  }
}

export async function docs(
  io: IO,
  name: string | undefined,
  options: { json?: boolean },
): Promise<number> {
  const loaded = await loadProject(io.cwd)
  const report = new Report(io, loaded.location?.root)
  report.add(loaded.diagnostics)
  const registry = loaded.project?.env.registry
  if (!registry || !report.ok) {
    if (options.json) writeJson(io, { ok: false, diagnostics: await report.json() })
    else io.stdout.write(await report.human())
    return 1
  }
  const commands = entries(registry.commands)
  if (name !== undefined) {
    const candidates = registry.commands.get(name) ?? []
    const selected = candidates[0]
    if (candidates.length !== 1 || !selected) {
      const names = (candidates.length ? candidates : commands).map((c) => c.name).join(', ')
      throw new UsageError(
        `${candidates.length ? 'Ambiguous' : 'Unknown'} command ${name}; candidates: ${names || '(none)'}`,
      )
    }
    const command = { ...identity(selected), schema: selected.schema }
    if (options.json) writeJson(io, { ok: report.ok, diagnostics: await report.json(), command })
    else {
      const schema = selected.schema
      const args = Object.entries(schema.args ?? {})
        .map(([key, value]) => `  ${key}  ${JSON.stringify(value)}`)
        .join('\n')
      io.stdout.write(
        `${await report.human()}@${command.short}  ${command.name}\n${schema.ai?.description ?? ''}\nArguments:\n${args || '  (none)'}\nBody: ${schema.body ?? 'none'}\nEvents: ${JSON.stringify(schema.events ?? {})}\n${(schema.ai?.pitfalls ?? []).map((p) => `Pitfall: ${p}\n`).join('')}`,
      )
    }
  } else {
    const list = commands.map((c) => ({
      ...identity(c),
      ...(c.schema.ai ? { description: c.schema.ai.description } : {}),
    }))
    const functions = entries(registry.functions).map(({ name, plugin, schema }) => ({
      name,
      plugin,
      ...schema,
      effect: schema.effect ?? 'read',
    }))
    if (options.json)
      writeJson(io, { ok: report.ok, diagnostics: await report.json(), commands: list, functions })
    else
      io.stdout.write(
        `${await report.human()}${list.map((c) => `@${c.short}  ${c.name}  ${c.description ?? ''}\n`).join('')}${functions.map((f) => `${f.name}  ${f.minArgs}..${f.maxArgs ?? 'many'}  ${f.effect}\n`).join('')}`,
      )
  }
  return report.ok ? 0 : 1
}
