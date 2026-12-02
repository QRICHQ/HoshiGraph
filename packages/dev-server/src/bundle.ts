import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { collectEndings } from '@hoshigraph/core'
import {
  byDiagnosticSource,
  compileProject,
  loadProject,
  type ProjectDiagnostic,
  runtimeOptions,
  updateAgents,
  writeLocks,
} from '@hoshigraph/project'
import type { GameBundle } from '@hoshigraph/runtime'
import { type AssetScanOptions, scanAssets } from './assets'

export interface BundleDiagnostic extends ProjectDiagnostic {
  line?: number
  col?: number
}
export interface GeneratedBundle {
  root: string
  title: string
  diagnostics: BundleDiagnostic[]
  data?: Omit<GameBundle, 'plugins' | 'migrate'>
  plugins: {
    id: string
    module: string
    dir: string
    meta: GameBundle['plugins'][number]['meta']
  }[]
  code?: string
}

export interface BundleOptions extends AssetScanOptions {
  workspace?: string
  syncAgents?: boolean
  write?: boolean
  frozen?: boolean
  fresh?: boolean
  loadModule?: (file: string) => Promise<Record<string, unknown>>
}

export async function generateBundle(
  root: string,
  options: BundleOptions = {},
): Promise<GeneratedBundle> {
  const result = await buildBundle(root, options)
  const sources = new Map<string, string>()
  for (const diagnostic of result.diagnostics) {
    if (!diagnostic.file || !diagnostic.range) continue
    let source = sources.get(diagnostic.file)
    if (source === undefined) {
      source = await readFile(path.join(result.root, diagnostic.file), 'utf8').catch(() => '')
      sources.set(diagnostic.file, source)
    }
    const prefix = source.slice(0, diagnostic.range.start)
    diagnostic.line = prefix.split('\n').length
    diagnostic.col = prefix.length - prefix.lastIndexOf('\n')
  }
  return result
}

async function buildBundle(root: string, options: BundleOptions): Promise<GeneratedBundle> {
  const loader = options.loadModule
  const loaded = await loadProject(root, {
    fresh: options.fresh,
    loadModule: loader
      ? async (file, directory) =>
          loader(directory ? await pluginModule(directory, file, options.workspace) : file)
      : undefined,
  })
  const result: GeneratedBundle = {
    root: loaded.location?.root ?? root,
    title: loaded.project?.config.title ?? 'HoshiGraph',
    diagnostics: [...loaded.diagnostics],
    plugins: [],
  }
  const project = loaded.project
  if (!project) return result
  const { compile, diagnostics } = await compileProject(project)
  result.diagnostics.push(
    ...diagnostics,
    ...project.env.registry.problems.map((p) => ({ ...p, severity: 'error' as const })),
    ...(compile?.diagnostics.toSorted(byDiagnosticSource) ?? []),
  )
  if (!compile?.program || result.diagnostics.some((d) => d.severity === 'error')) return result
  const { program, locks } = compile
  const assembled = await runtimeOptions(project, program)
  result.diagnostics.push(...assembled.diagnostics)
  if (!assembled.options || result.diagnostics.some((d) => d.severity === 'error')) return result
  if (options.write !== false) {
    const issues = await writeLocks(result.root, locks, {
      frozen: options.frozen ?? false,
    })
    result.diagnostics.push(...issues)
    if (issues.some((d) => d.severity === 'error')) return result
  }
  const runtime = assembled.options
  result.data = {
    title: project.config.title,
    screens: {
      splash:
        project.config.screens?.splash === false
          ? false
          : (project.config.screens?.splash?.map((item) => ({
              src: item.src,
              duration: item.duration ?? 3000,
              skippable: item.skippable ?? true,
            })) ?? false),
      title: project.config.screens?.title ?? {},
    },
    gallery: {
      cg: project.config.gallery?.cg ?? [],
      music: project.config.gallery?.music ?? [],
      endings: project.config.gallery?.endings ?? {},
    },
    endings: collectEndings(program),
    program,
    entry: runtime.entry,
    characters: runtime.characters ?? {},
    definitions: Object.fromEntries(
      Object.entries(project.characters).map(([id, character]) => [id, character.definition]),
    ),
    data: runtime.data ?? {},
    content: runtime.content as GameBundle['content'],
    game: runtime.game,
    assets: await scanAssets(result.root, options),
  }
  result.data.assetHashes = Object.fromEntries(
    await Promise.all(
      Object.entries(result.data.assets).map(async ([name, url]) => [
        name,
        createHash('sha256')
          .update(await readFile(path.join(result.root, decodeURIComponent(url))))
          .digest('hex'),
      ]),
    ),
  )
  result.data.sourceLines = Object.fromEntries(
    await Promise.all(
      program.files.map(async (file) => {
        const source = await readFile(path.join(result.root, file), 'utf8')
        return [file, [0, ...Array.from(source.matchAll(/\n/g), (match) => (match.index ?? 0) + 1)]]
      }),
    ),
  )
  for (const plugin of project.plugins) {
    const dir = await realpath(plugin.dir)
    const module = plugin.manifest.runtime
      ? await pluginModule(
          plugin.dir,
          path.resolve(dir, plugin.manifest.runtime),
          options.workspace,
        )
      : ''
    result.plugins.push({
      id: plugin.id,
      module,
      dir,
      meta: {
        version: plugin.version,
        dependsOn: Object.keys(plugin.manifest.dependsOn ?? {}),
        optionalDependsOn: Object.keys(plugin.manifest.optionalDependsOn ?? {}),
        provides: plugin.manifest.provides,
      },
    })
  }
  const dependsOn = project.plugins.map((plugin) => plugin.id)
  for (const { id, file } of project.projectPlugins)
    result.plugins.push({
      id,
      module: file,
      dir: path.dirname(file),
      meta: { version: '0.0.0', dependsOn },
    })
  const imports = result.plugins.map((plugin, index) =>
    plugin.module
      ? `import plugin${index} from ${JSON.stringify(plugin.module)};`
      : `const plugin${index} = { id: ${JSON.stringify(plugin.id)}, setup() {} };`,
  )
  const definitions = (project.logic ?? []).map((file, index) => {
    imports.push(`import * as logic${index} from ${JSON.stringify(file)};`)
    return `...logicFunctions(logic${index}, ${JSON.stringify(file)})`
  })
  if (definitions.length) imports.push("import { logicFunctions } from '@hoshigraph/plugin-sdk';")
  imports.push(`const functions = {${definitions.join(',')}};`)
  if (runtime.migrate)
    imports.push(`import config from ${JSON.stringify(project.location.configPath)};`)
  result.code = `${imports.join('\n')}\nconst game = ${JSON.stringify(result.data)};\ngame.plugins = [${result.plugins.map((plugin, index) => `{ definition: plugin${index}, meta: ${JSON.stringify(plugin.meta)} }`).join(',')}];\ngame.functions = functions;\n${runtime.migrate ? 'game.migrate = config.migrate;\n' : ''}export default game;\n`
  if (options.syncAgents) result.diagnostics.push(...(await updateAgents(project, 'reload')))
  return result
}

/** Keep compile-time registration and browser imports on the same workspace source entry. */
async function pluginModule(
  directory: string,
  fallback: string,
  workspace?: string,
): Promise<string> {
  const dir = await realpath(directory)
  if (workspace && isInside(workspace, dir) && !dir.split(path.sep).includes('node_modules')) {
    const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
    const source: unknown = manifest.exports?.['.']?.['@hoshigraph/source']
    if (typeof source === 'string') return path.resolve(dir, source)
  }
  return realpath(fallback)
}

export function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  )
}
export function diagnosticText(diagnostic: BundleDiagnostic): string {
  const location = diagnostic.file
    ? `${diagnostic.file}${diagnostic.line === undefined ? '' : `:${diagnostic.line}:${diagnostic.col ?? 1}`}: `
    : ''
  return `${location}${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`
}
