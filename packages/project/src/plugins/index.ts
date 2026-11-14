import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createPluginHost, isPluginDefinition, type PluginRuntime } from '@hoshigraph/core'
import { ProjectDiagnostics } from '../diagnostics'
import { comparePaths, errorReason, isPackageName, relativePath } from '../internal'
import { readSource } from '../source'
import type { LoadedPlugin, ProjectDiagnostic } from '../types'
import { findPackage } from './locate'
import { validateManifest } from './manifest'
import { orderPlugins } from './order'

let revision = 0

/** sourceFile is the project-relative file declaring these package names. */
export async function loadPlugins(
  root: string,
  packages: string[],
  sourceFile = 'hoshi.config.ts',
  options: import('../types').ProjectLoadOptions = {},
): Promise<{ plugins: LoadedPlugin[]; runtime: PluginRuntime; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  const candidates: LoadedPlugin[] = []
  const plugins: LoadedPlugin[] = []
  const host = createPluginHost()
  for (const name of packages) {
    const dir = isPackageName(name) ? await findPackage(root, name) : undefined
    if (!dir) {
      diagnostics.report('HS5201', { name }, { file: sourceFile })
      continue
    }
    const file = relativePath(root, path.join(dir, 'package.json'))
    const source = await readSource(root, file)
    let json: unknown
    try {
      if (source.text === undefined) throw new Error('unreadable manifest')
      json = JSON.parse(source.text)
    } catch {
      diagnostics.report(
        'HS5202',
        { path: 'package.json', expected: 'readable UTF-8 JSON' },
        { file },
      )
      continue
    }
    const validated = validateManifest(json, dir, file, diagnostics)
    if (!validated) continue
    const { manifest, version } = validated
    const { id } = manifest
    const plugin: LoadedPlugin = {
      id,
      version,
      package: name,
      dir,
      manifest,
      schemas: { id, version },
    }
    candidates.push(plugin)
  }
  const first = new Map<string, LoadedPlugin>()
  for (const plugin of candidates) {
    if (first.has(plugin.id))
      diagnostics.report(
        'HS5209',
        { id: plugin.id },
        { file: relativePath(root, `${plugin.dir}/package.json`) },
      )
    else first.set(plugin.id, plugin)
  }
  const ordered = orderPlugins(root, [...first.values()], diagnostics)
  for (const plugin of ordered) {
    const { id, version, dir, manifest } = plugin
    const file = relativePath(root, path.join(dir, 'package.json'))
    if (manifest.runtime !== undefined) {
      let definition: unknown
      try {
        const file = path.resolve(dir, manifest.runtime)
        const url = pathToFileURL(file)
        if (options.fresh) url.searchParams.set('hoshi', String(++revision))
        definition = (
          options.loadModule ? await options.loadModule(file, dir) : await import(url.href)
        ).default
      } catch (error) {
        diagnostics.report('HS5203', { id, reason: errorReason(error, root) }, { file })
        continue
      }
      if (!isPluginDefinition(definition)) {
        diagnostics.report('HS5204', { id, problem: { kind: 'shape' } }, { file })
        continue
      }
      if (definition.id !== id) {
        diagnostics.report(
          'HS5204',
          { id, problem: { kind: 'id', actual: definition.id } },
          { file },
        )
        continue
      }
      const collection = host.register(definition, {
        version,
        dependsOn: Object.keys(manifest.dependsOn ?? {}),
        optionalDependsOn: Object.keys(manifest.optionalDependsOn ?? {}),
        provides: manifest.provides,
      })
      if (!collection.ok) {
        diagnostics.report('HS5204', { id, problem: collection.problem }, { file })
        continue
      }
      for (const issue of collection.issues)
        diagnostics.report('HS5210', { id, ...issue }, { file })
      plugin.schemas = collection.schemas
    }
    plugins.push(plugin)
  }
  const loaded = new Set(plugins.map((plugin) => plugin.id))
  for (const plugin of plugins)
    for (const [dependency, range] of Object.entries(plugin.manifest.dependsOn ?? {}).sort(
      ([a], [b]) => comparePaths(a, b),
    ))
      if (!loaded.has(dependency))
        diagnostics.report(
          'HS5206',
          { id: plugin.id, dependency, range },
          { file: relativePath(root, `${plugin.dir}/package.json`) },
        )
  return { plugins, runtime: host.runtime(), diagnostics: diagnostics.items }
}
