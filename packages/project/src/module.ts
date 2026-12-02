import { readFileSync, realpathSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transformSync } from 'rolldown/experimental'
import type { ProjectLoadOptions } from './types'

const roots = new Set<string>()
let revision = 0

function enableProjectTypescript(root: string): void {
  const first = roots.size === 0
  roots.add(realpathSync(root) + path.sep)
  if (!first) return
  registerHooks({
    load(url, context, nextLoad) {
      if (!url.startsWith('file:')) return nextLoad(url, context)
      const file = fileURLToPath(url)
      if (
        !/\.(?:[cm]?ts|tsx)$/.test(file) ||
        file.split(path.sep).includes('node_modules') ||
        !Array.from(roots).some((prefix) => file.startsWith(prefix))
      )
        return nextLoad(url, context)

      // Supply JavaScript directly: Node's TypeScript loader would strip or reject the input.
      const result = transformSync(file, readFileSync(file, 'utf8'), {
        jsx: { runtime: 'automatic', importSource: 'react' },
        sourcemap: true,
      })
      if (result.errors.length) throw result.errors[0]
      const map = Buffer.from(JSON.stringify(result.map)).toString('base64')
      return {
        shortCircuit: true,
        format:
          file.endsWith('.cts') || context.format === 'commonjs-typescript' ? 'commonjs' : 'module',
        source: `${result.code}\n//# sourceMappingURL=data:application/json;base64,${map}`,
      }
    },
  })
}

export async function loadProjectModule(
  root: string,
  file: string,
  options: ProjectLoadOptions,
  packageDir?: string,
): Promise<Record<string, unknown>> {
  if (options.loadModule)
    return packageDir ? options.loadModule(file, packageDir) : options.loadModule(file)
  enableProjectTypescript(root)
  const url = pathToFileURL(file)
  if (options.fresh) url.searchParams.set('hoshi', String(++revision))
  return import(url.href)
}
