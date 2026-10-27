import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { collectSchemas, isPluginDefinition } from '@hoshigraph/core'
import { ProjectDiagnostics } from '../diagnostics'
import { errorReason, isPackageName, relativePath } from '../internal'
import { readSource } from '../source'
import type { LoadedPlugin, ProjectDiagnostic } from '../types'
import { findPackage } from './locate'
import { validateManifest } from './manifest'
import { orderPlugins } from './order'

/** sourceFile is the project-relative file declaring these package names. */
export async function loadPlugins(
  root: string,
  packages: string[],
  sourceFile = 'hoshi.config.ts',
): Promise<{ plugins: LoadedPlugin[]; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  const plugins: LoadedPlugin[] = []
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
    if (manifest.runtime !== undefined) {
      let definition: unknown
      try {
        definition = (await import(pathToFileURL(path.resolve(dir, manifest.runtime)).href)).default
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
      const collection = collectSchemas(definition, version)
      if (!collection.ok) {
        diagnostics.report('HS5204', { id, problem: collection.problem }, { file })
        continue
      }
      plugin.definition = definition
      plugin.schemas = collection.schemas
    }
    plugins.push(plugin)
  }
  return { plugins: orderPlugins(root, plugins, diagnostics), diagnostics: diagnostics.items }
}
