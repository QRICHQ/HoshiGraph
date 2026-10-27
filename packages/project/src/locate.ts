import { lstat } from 'node:fs/promises'
import path from 'node:path'
import type { ProjectLocation } from './types'

export async function findProject(from: string): Promise<ProjectLocation | undefined> {
  let root = path.resolve(from)
  for (;;) {
    const configPath = path.join(root, 'hoshi.config.ts')
    try {
      if ((await lstat(configPath)).isFile()) return { root, configPath }
    } catch {
      /* Try the parent. */
    }
    const parent = path.dirname(root)
    if (parent === root) return undefined
    root = parent
  }
}
