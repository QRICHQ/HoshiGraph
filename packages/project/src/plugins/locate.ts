import { stat } from 'node:fs/promises'
import path from 'node:path'

/** Deliberately bypass exports and preserve the lexical package path, including workspace links. */
export async function findPackage(root: string, name: string): Promise<string | undefined> {
  let dir = path.resolve(root)
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name)
    try {
      if ((await stat(path.join(candidate, 'package.json'))).isFile()) return candidate
    } catch {
      /* Try the next ancestor. */
    }
    const parent = path.dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}
