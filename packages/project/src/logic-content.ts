import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import { canonicalJson } from '@hoshigraph/script'
import { comparePaths, relativePath } from './internal'

const sha256 = (source: string | Buffer): string =>
  createHash('sha256').update(source).digest('hex')

/** Scan the runtime module graph before tree shaking, without emitting a bundle. */
export async function logicContent(root: string, entries: string[]): Promise<string> {
  const base = await realpath(root)
  const files = new Set<string>()
  const manifests = new Set<string>()
  if (entries.length) {
    const { scan } = await import('rolldown/experimental')
    await scan({
      input: entries,
      platform: 'node',
      transform: { jsx: { runtime: 'automatic', importSource: 'react' } },
      resolve: { conditionNames: ['@hoshigraph/source', 'node', 'import', 'default'] },
      onLog(level, log, forward) {
        forward(log.code === 'UNRESOLVED_IMPORT' ? 'error' : level, log)
      },
      plugins: [
        {
          name: 'logic-content',
          async resolveId(id, importer, options) {
            if (!importer || id.startsWith('.') || path.isAbsolute(id) || isBuiltin(id)) return
            const resolved = await this.resolve(id, importer, options)
            const manifest = resolved?.packageJsonPath
            // Self-references and local import aliases resolve to the project's own package.
            if (manifest && !(base + path.sep).startsWith(path.dirname(manifest) + path.sep))
              manifests.add(manifest)
            return resolved
          },
          moduleParsed(module) {
            if (path.isAbsolute(module.id)) files.add(module.id)
          },
        },
      ],
    })
  }
  const packages = new Map<string, [string, string]>()
  for (const file of manifests) {
    const { name, version } = JSON.parse(await readFile(file, 'utf8'))
    if (typeof name !== 'string' || typeof version !== 'string')
      throw new Error(`Missing package name or version in ${file}`)
    packages.set(JSON.stringify([name, version]), [name, version])
  }
  const packageDirs = [...manifests].map((file) => path.dirname(file) + path.sep)
  const modules: [string, string][] = []
  for (const file of files) {
    if (!packageDirs.some((dir) => file.startsWith(dir)))
      modules.push([relativePath(base, file), sha256(await readFile(file))])
  }
  modules.sort(([a], [b]) => comparePaths(a, b))
  return sha256(
    canonicalJson({
      modules,
      packages: [...packages.values()].sort(
        ([a, av], [b, bv]) => comparePaths(a, b) || comparePaths(av, bv),
      ),
    }),
  )
}
