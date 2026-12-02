import type { Registered } from '@hoshigraph/script'
import { comparePaths } from './internal'
import type { Project } from './types'

function entries<T>(registry: ReadonlyMap<string, readonly Registered<T>[]>): Registered<T>[] {
  return [...registry]
    .flatMap(([key, values]) => values.filter((entry) => entry.name === key))
    .sort((a, b) => comparePaths(a.name, b.name))
}

export function commandIdentity(entry: Registered<unknown>): {
  name: string
  short: string
  plugin: string
} {
  return {
    name: entry.name,
    short: entry.name.slice(entry.plugin.length + 1),
    plugin: entry.plugin,
  }
}

export function projectCatalog(project: Project): {
  commands: { name: string; short: string; plugin: string; description?: string }[]
  functions: { name: string; plugin: string; minArgs: number; maxArgs?: number; effect: string }[]
} {
  const registry = project.env.registry
  return {
    commands: entries(registry.commands).map((entry) => ({
      ...commandIdentity(entry),
      ...(entry.schema.ai ? { description: entry.schema.ai.description } : {}),
    })),
    functions: entries(registry.functions).map(({ name, plugin, schema }) => ({
      name,
      plugin,
      minArgs: schema.minArgs,
      ...(schema.maxArgs === undefined ? {} : { maxArgs: schema.maxArgs }),
      effect: schema.effect ?? 'read',
    })),
  }
}
