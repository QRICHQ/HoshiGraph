import { type CompileResult, collectEndings, compile, createRegistry } from '@hoshigraph/script'
import { loadAssetCheck } from './assets'
import { loadCharacters } from './characters'
import { loadConfig } from './config'
import { ProjectDiagnostics } from './diagnostics'
import { discoverFiles } from './discover'
import { comparePaths, errorCode, relativePath } from './internal'
import { findProject } from './locate'
import { loadLogic } from './logic'
import { loadPlugins } from './plugins'
import { readSource } from './source'
import type { Project, ProjectDiagnostic, ProjectLocation } from './types'

export async function loadProject(
  from: string,
  options: import('./types').ProjectLoadOptions = {},
): Promise<{ location?: ProjectLocation; project?: Project; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  const { location, diagnostics: located } = await findProject(from)
  if (!location) return { diagnostics: located }
  const discovered = await discoverFiles(location.root)
  diagnostics.items.push(...discovered.diagnostics)
  const configured = await loadConfig(location, options)
  diagnostics.items.push(...configured.diagnostics)
  // The location survives a broken config so callers can still show root-relative paths.
  if (!configured.config) return { location, diagnostics: diagnostics.items }
  const { config } = configured
  const { files } = discovered
  const characters = await loadCharacters(location.root, files.characters)
  const assets = await loadAssetCheck(location.root).catch((error: unknown) => {
    diagnostics.report('HS5101', { file: 'assets', reason: errorCode(error) }, { file: 'assets' })
    return undefined
  })
  const plugins = await loadPlugins(
    location.root,
    config.plugins,
    relativePath(location.root, location.configPath),
    options,
    files.plugins,
  )
  diagnostics.items.push(...characters.diagnostics, ...plugins.diagnostics)
  const logic = await loadLogic(location.root, options)
  diagnostics.items.push(...logic.diagnostics)
  const env = {
    assets,
    characters: characters.characters,
    registry: createRegistry(
      [
        ...plugins.plugins.map((plugin) => plugin.schemas),
        ...plugins.projectPlugins.map((plugin) => plugin.schemas),
        ...logic.schemas,
      ],
      config.aliases,
    ),
  }
  return {
    location,
    project: {
      location,
      files,
      config,
      characters: characters.characters,
      plugins: plugins.plugins,
      projectPlugins: plugins.projectPlugins,
      runtime: {
        ...plugins.runtime,
        functions: { ...plugins.runtime.functions, ...logic.functions },
      },
      logic: logic.files,
      env,
    },
    diagnostics: diagnostics.items,
  }
}
export async function compileProject(
  project: Project,
  override?: { path: string; text: string },
): Promise<{ compile?: CompileResult; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  async function read(paths: string[]): Promise<{ path: string; text: string }[]> {
    const files: { path: string; text: string }[] = []
    for (const path of paths) {
      const source = await readSource(project.location.root, path)
      diagnostics.items.push(...source.diagnostics)
      if (source.text !== undefined) files.push({ path, text: source.text })
    }
    return files
  }
  // Discovery already reported these; an unlisted directory hides scripts just like a failed read.
  if (project.files.unreadable.length) return { diagnostics: diagnostics.items }
  const files = await read(project.files.scripts.filter((file) => file !== override?.path))
  if (override) {
    files.push(override)
    files.sort((a, b) => comparePaths(a.path, b.path))
  }
  const locks = await read(project.files.locks)
  // An incomplete input set would migrate unreadable files' IDs as deleted.
  if (diagnostics.items.some((diagnostic) => diagnostic.code === 'HS5101'))
    return { diagnostics: diagnostics.items }
  const result = compile({
    files,
    locks,
    env: project.env,
    entry: project.config.entry,
    lint: project.config.lint,
    gameVersion: project.config.version,
  })
  if (result.program && !Object.hasOwn(result.program.labels, project.config.entry))
    diagnostics.report('HS5006', { label: project.config.entry }, { file: 'hoshi.config.ts' })
  if (result.program) {
    const endings = new Set(collectEndings(result.program))
    for (const name of Object.keys(project.config.gallery?.endings ?? {}))
      if (!endings.has(name)) diagnostics.report('HS5007', { name }, { file: 'hoshi.config.ts' })
  }
  return { compile: result, diagnostics: diagnostics.items }
}
