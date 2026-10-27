import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { ProjectDiagnostics } from './diagnostics'
import type { ProjectDiagnostic, ProjectLocation } from './types'

export async function findProject(
  from: string,
): Promise<{ location?: ProjectLocation; diagnostics: ProjectDiagnostic[] }> {
  let root = path.resolve(from)
  for (;;) {
    const configPath = path.join(root, 'hoshi.config.ts')
    try {
      if ((await lstat(configPath)).isFile())
        return { location: { root, configPath }, diagnostics: [] }
    } catch {
      /* Try the parent. */
    }
    const parent = path.dirname(root)
    if (parent === root) break
    root = parent
  }
  const diagnostics = new ProjectDiagnostics()
  diagnostics.report('HS5001', { dir: from })
  return { diagnostics: diagnostics.items }
}
