import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { collectEndings } from '@hoshigraph/core'
import {
  compileProject,
  loadProject,
  type ProjectDiagnostic,
  runtimeOptions,
  writeLocks,
} from '@hoshigraph/project'
import type { GameBundle } from '@hoshigraph/runtime'
import { scanAssets } from './assets'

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

export interface BundleOptions {
  workspace?: string
  warn?: (message: string) => void
  write?: boolean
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
  if (!project || result.diagnostics.some((d) => d.severity === 'error')) return result
  const compiled = await compileProject(project)
  result.diagnostics.push(
    ...compiled.diagnostics,
    ...project.env.registry.problems.map((p) => ({ ...p, severity: 'error' as const })),
    ...(compiled.compile?.diagnostics ?? []),
  )
  const program = compiled.compile?.program
  if (!program || result.diagnostics.some((d) => d.severity === 'error')) return result
  const assembled = await runtimeOptions(project, program)
  result.diagnostics.push(...assembled.diagnostics)
  if (!assembled.options || result.diagnostics.some((d) => d.severity === 'error')) return result
  if (options.write !== false)
    result.diagnostics.push(...(await writeLocks(result.root, compiled.compile?.locks ?? [])))
  if (result.diagnostics.some((d) => d.severity === 'error')) return result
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
    gallery: { cg: project.config.gallery?.cg ?? [], music: project.config.gallery?.music ?? [] },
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
    assets: await scanAssets(result.root, options.warn),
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
  const imports = result.plugins.map((plugin, index) =>
    plugin.module
      ? `import plugin${index} from ${JSON.stringify(plugin.module)};`
      : `const plugin${index} = { id: ${JSON.stringify(plugin.id)}, setup() {} };`,
  )
  for (const [index, file] of (project.logic ?? []).entries())
    imports.push(`import * as logic${index} from ${JSON.stringify(file)};`)
  const logic = (project.logic ?? []).map((_, index) => `...logic${index}`).join(',')
  imports.push(
    `const functions = Object.fromEntries(Object.entries({${logic}}).map(([name, fn]) => [name, {minArgs: fn.length, effect: 'read', call: (_ctx, ...args) => fn(...args)}]));`,
  )
  if (runtime.migrate)
    imports.push(`import config from ${JSON.stringify(project.location.configPath)};`)
  result.code = `${imports.join('\n')}\nconst game = ${JSON.stringify(result.data)};\ngame.plugins = [${result.plugins.map((plugin, index) => `{ definition: plugin${index}, meta: ${JSON.stringify(plugin.meta)} }`).join(',')}];\ngame.functions = functions;\n${runtime.migrate ? 'game.migrate = config.migrate;\n' : ''}export default game;\n`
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
