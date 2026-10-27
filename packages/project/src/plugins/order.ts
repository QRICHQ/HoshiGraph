import { RUNTIME_VERSION } from '@hoshigraph/core'
import { satisfies } from 'semver'
import type { ProjectDiagnostics } from '../diagnostics'
import { comparePaths, relativePath } from '../internal'
import type { LoadedPlugin } from '../types'
import { semverOptions } from './manifest'

/** The graph takes the first configured occurrence; duplicates still reach createRegistry. */
export function orderPlugins(
  root: string,
  plugins: LoadedPlugin[],
  diagnostics: ProjectDiagnostics,
): LoadedPlugin[] {
  const first = new Map<string, LoadedPlugin>()
  for (const plugin of plugins) if (!first.has(plugin.id)) first.set(plugin.id, plugin)
  const dependencies = new Map<string, Set<string>>()
  for (const plugin of plugins) {
    const { id, manifest } = plugin
    const location = { file: relativePath(root, `${plugin.dir}/package.json`) }
    if (!satisfies(RUNTIME_VERSION, manifest.engine, semverOptions))
      diagnostics.report(
        'HS5205',
        { id, range: manifest.engine, version: RUNTIME_VERSION },
        location,
      )
    const edges = new Set<string>()
    for (const field of ['dependsOn', 'optionalDependsOn'] as const) {
      for (const [dependency, range] of Object.entries(manifest[field] ?? {}).sort(([a], [b]) =>
        comparePaths(a, b),
      )) {
        const target = first.get(dependency)
        if (!target) {
          if (field === 'dependsOn')
            diagnostics.report('HS5206', { id, dependency, range }, location)
        } else {
          edges.add(dependency)
          if (!satisfies(target.version, range, semverOptions))
            diagnostics.report(
              'HS5207',
              { id, dependency, range, version: target.version },
              location,
            )
        }
      }
    }
    if (first.get(id) === plugin) dependencies.set(id, edges)
  }
  const ids = [...first.keys()].sort(comparePaths)
  const remaining = new Map(ids.map((id) => [id, new Set(dependencies.get(id))]))
  const sorted: string[] = []
  while (remaining.size) {
    const ready = [...remaining.keys()]
      .filter((id) => remaining.get(id)?.size === 0)
      .sort(comparePaths)[0]
    if (ready === undefined) break
    sorted.push(ready)
    remaining.delete(ready)
    for (const edges of remaining.values()) edges.delete(ready)
  }
  // A DFS back edge gives an actual closed cycle, never a downstream blocked node.
  const visited = new Set<string>()
  const stack: string[] = []
  const active = new Map<string, number>()
  function visit(id: string): void {
    const index = active.get(id)
    if (index !== undefined) {
      const plugin = first.get(id)
      diagnostics.report(
        'HS5208',
        { cycle: [...stack.slice(index), id] },
        plugin ? { file: relativePath(root, `${plugin.dir}/package.json`) } : {},
      )
      return
    }
    if (visited.has(id)) return
    visited.add(id)
    active.set(id, stack.length)
    stack.push(id)
    for (const dep of [...(dependencies.get(id) ?? [])].sort(comparePaths)) visit(dep)
    stack.pop()
    active.delete(id)
  }
  for (const id of [...remaining.keys()].sort(comparePaths)) visit(id)
  sorted.push(...[...remaining.keys()].sort(comparePaths))
  return sorted.flatMap((id) => plugins.filter((plugin) => plugin.id === id))
}
