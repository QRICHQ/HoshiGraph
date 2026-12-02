import path from 'node:path'
import {
  createPluginHost,
  isPluginDefinition,
  type PluginMeta,
  type PluginRuntime,
} from '@hoshigraph/core'
import { ProjectDiagnostics } from '../diagnostics'
import { comparePaths, errorReason, isPackageName, relativePath } from '../internal'
import { loadProjectModule } from '../module'
import { readSource } from '../source'
import type { LoadedPlugin, Project, ProjectDiagnostic } from '../types'
import { findPackage } from './locate'
import { validateManifest } from './manifest'
import { orderPlugins } from './order'

/** sourceFile is the project-relative file declaring these package names. */
export async function loadPlugins(
  root: string,
  packages: string[],
  sourceFile = 'hoshi.config.ts',
  options: import('../types').ProjectLoadOptions = {},
  entries: string[] = [],
): Promise<{
  plugins: LoadedPlugin[]
  projectPlugins: Project['projectPlugins']
  runtime: PluginRuntime
  diagnostics: ProjectDiagnostic[]
}> {
  const diagnostics = new ProjectDiagnostics()
  const candidates: LoadedPlugin[] = []
  const plugins: LoadedPlugin[] = []
  const host = createPluginHost()
  async function register(
    id: string,
    entry: string,
    file: string,
    meta: PluginMeta,
    packageDir?: string,
  ) {
    let definition: unknown
    try {
      definition = (await loadProjectModule(root, entry, options, packageDir)).default
    } catch (error) {
      diagnostics.report('HS5203', { id, reason: errorReason(error, root) }, { file })
      return
    }
    if (!isPluginDefinition(definition)) {
      diagnostics.report('HS5204', { id, problem: { kind: 'shape' } }, { file })
      return
    }
    if (definition.id !== id) {
      if (packageDir)
        diagnostics.report(
          'HS5204',
          { id, problem: { kind: 'id', actual: definition.id } },
          { file },
        )
      else diagnostics.report('HS5103', { id, actual: definition.id }, { file })
      return
    }
    const collection = host.register(definition, meta)
    if (!collection.ok) {
      diagnostics.report('HS5204', { id, problem: collection.problem }, { file })
      return
    }
    for (const issue of collection.issues) diagnostics.report('HS5210', { id, ...issue }, { file })
    return collection.schemas
  }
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
      const schemas = await register(
        id,
        path.resolve(dir, manifest.runtime),
        file,
        {
          version,
          dependsOn: Object.keys(manifest.dependsOn ?? {}),
          optionalDependsOn: Object.keys(manifest.optionalDependsOn ?? {}),
          provides: manifest.provides,
        },
        dir,
      )
      if (!schemas) continue
      plugin.schemas = schemas
    }
    const fragment = await readSource(
      root,
      relativePath(root, path.join(dir, 'AGENTS.fragment.md')),
      { optional: true },
    )
    diagnostics.items.push(...fragment.diagnostics)
    if (fragment.text !== undefined) plugin.agentsFragment = fragment.text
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
  const projectPlugins: Project['projectPlugins'] = []
  const ids = new Set(first.keys())
  const meta = { version: '0.0.0', dependsOn: [...loaded] }
  for (const file of entries) {
    const id = path.basename(file, path.extname(file))
    if (ids.has(id)) {
      diagnostics.report('HS5209', { id }, { file })
      continue
    }
    ids.add(id)
    const entry = path.resolve(root, file)
    const schemas = await register(id, entry, file, meta)
    if (schemas) projectPlugins.push({ id, file: entry, schemas })
  }
  return { plugins, projectPlugins, runtime: host.runtime(), diagnostics: diagnostics.items }
}
