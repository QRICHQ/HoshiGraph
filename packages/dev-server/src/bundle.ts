import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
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
  plugins: { id: string; module: string; meta: GameBundle['plugins'][number]['meta'] }[]
  code?: string
}

export interface BundleOptions {
  workspace?: string
  warn?: (message: string) => void
  write?: boolean
  fresh?: boolean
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
  const loaded = await loadProject(root, { fresh: options.fresh })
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
  for (const plugin of project.plugins) {
    let module = plugin.manifest.runtime ? path.resolve(plugin.dir, plugin.manifest.runtime) : ''
    const dir = await realpath(plugin.dir)
    if (
      options.workspace &&
      isInside(options.workspace, dir) &&
      !dir.split(path.sep).includes('node_modules')
    ) {
      const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
      const source = manifest.exports?.['.']?.['@hoshigraph/source']
      if (typeof source === 'string') module = path.resolve(dir, source)
    }
    result.plugins.push({
      id: plugin.id,
      module,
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
  if (runtime.migrate)
    imports.push(`import config from ${JSON.stringify(project.location.configPath)};`)
  result.code = `${imports.join('\n')}\nconst game = ${JSON.stringify(result.data)};\ngame.plugins = [${result.plugins.map((plugin, index) => `{ definition: plugin${index}, meta: ${JSON.stringify(plugin.meta)} }`).join(',')}];\n${runtime.migrate ? 'game.migrate = config.migrate;\n' : ''}export default game;\n`
  return result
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
