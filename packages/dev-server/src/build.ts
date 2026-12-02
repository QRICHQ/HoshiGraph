import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findProject } from '@hoshigraph/project'
import { build, normalizePath, type Plugin } from 'vite'
import { assetFiles } from './assets'
import { type BundleDiagnostic, generateBundle, isInside } from './bundle'
import { htmlShell, productionEntry, themeImports } from './entry'

const marker = '.hoshi-build'

export class OutputDirectoryError extends Error {}

interface BuildResult {
  root: string
  diagnostics: BundleDiagnostic[]
  output?: { dir: string; files: number; bytes: number }
}

/** Only a regular marker authorizes replacement; do not follow a symlink at the destination. */
async function existingOutput(dir: string): Promise<boolean> {
  const info = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!info) return false
  if (info.isDirectory()) {
    const entries = await readdir(dir, { withFileTypes: true })
    if (!entries.length || entries.some((entry) => entry.name === marker && entry.isFile()))
      return true
  }
  throw new OutputDirectoryError(
    `Expected an empty output directory or one marked with ${marker}: ${dir}`,
  )
}

function gamePlugin(root: string, title: string, game: string, entry: string): Plugin {
  const html = normalizePath(path.join(root, 'index.html'))
  return {
    name: 'hoshigraph-build',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === html) return html
      if (id === 'virtual:hoshi/entry' || id === 'virtual:hoshi/game') return `\0${id}`
      if (importer?.startsWith('\0virtual:hoshi/') && id.startsWith('@hoshigraph/'))
        return this.resolve(id, fileURLToPath(import.meta.url), { skipSelf: true })
    },
    load(id) {
      if (id === html)
        return htmlShell(
          title,
          '<div id="game"></div><script type="module" src="virtual:hoshi/entry"></script>',
        )
      if (id === '\0virtual:hoshi/entry') return entry
      if (id === '\0virtual:hoshi/game') return game
    },
  }
}

/** Compile before creating output; finish Vite and asset copies before replacing a previous build. */
export async function buildGame(
  from: string,
  options: { out?: string; frozen?: boolean; warn?: (message: string) => void } = {},
): Promise<BuildResult> {
  const found = await findProject(from)
  if (!found.location) return { root: from, diagnostics: found.diagnostics }
  const { root } = found.location
  const dir = options.out ? path.resolve(from, options.out) : path.join(root, 'dist')
  if (isInside(dir, root))
    throw new OutputDirectoryError(`Output would replace the project: ${dir}`)
  const exists = await existingOutput(dir)
  const bundle = await generateBundle(root, {
    frozen: options.frozen,
    base: './',
    exclude: dir,
    warn: options.warn,
    fresh: true,
  })
  const result: BuildResult = { root, diagnostics: bundle.diagnostics }
  if (!bundle.code) return result

  // Collect before creating the staging directory, even when --out is below assets/.
  const assets: string[] = []
  for await (const file of assetFiles(root, dir)) assets.push(file)
  const parent = path.dirname(dir)
  await mkdir(parent, { recursive: true })
  const stage = await mkdtemp(path.join(parent, '.hoshi-build-'))
  const site = path.join(stage, 'site')
  let holdingPrevious = false
  try {
    const viteRoot = await realpath(root)
    await build({
      root: viteRoot,
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
      publicDir: false,
      base: './',
      logLevel: 'silent',
      plugins: [
        gamePlugin(viteRoot, bundle.title, bundle.code, productionEntry(await themeImports(root))),
      ],
      define: {
        'import.meta.env.DEV': 'false',
        'import.meta.env.PROD': 'true',
        'process.env.NODE_ENV': '"production"',
      },
      build: {
        outDir: site,
        // Keep hashed modules separate from user assets with arbitrary original names.
        assetsDir: 'static',
        rolldownOptions: { input: normalizePath(path.join(viteRoot, 'index.html')) },
      },
    })
    for (const file of assets) {
      const target = path.join(site, 'assets', file)
      await mkdir(path.dirname(target), { recursive: true })
      await copyFile(path.join(root, 'assets', file), target)
    }
    await writeFile(path.join(site, marker), '')
    let files = 0,
      bytes = 0
    for (const entry of await readdir(site, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue
      files++
      bytes += (await stat(path.join(entry.parentPath, entry.name))).size
    }
    const previous = path.join(stage, 'previous')
    if (exists) {
      await rename(dir, previous)
      holdingPrevious = true
    }
    try {
      await rename(site, dir)
    } catch (error) {
      if (exists) await rename(previous, dir)
      holdingPrevious = false
      throw error
    }
    holdingPrevious = false
    result.output = { dir, files, bytes }
    return result
  } finally {
    if (!holdingPrevious) await rm(stage, { recursive: true, force: true })
  }
}
