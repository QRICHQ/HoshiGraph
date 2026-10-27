import { randomBytes } from 'node:crypto'
import { chmod, open, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { CompileResult } from '@hoshigraph/script'
import { ProjectDiagnostics } from './diagnostics'
import { errorCode } from './internal'
import type { ProjectDiagnostic } from './types'

type LockUpdate = CompileResult['locks'][number]

/** Atomic replace through a dot-prefixed sibling, which discovery skips if a crash leaves it. */
export async function writeSource(
  root: string,
  file: string,
  text: string | null,
): Promise<ProjectDiagnostic[]> {
  const diagnostics = new ProjectDiagnostics()
  const target = path.resolve(root, file)
  if (text === null) {
    try {
      await rm(target, { force: true })
    } catch (error) {
      diagnostics.report('HS5301', { file, reason: errorCode(error) }, { file })
    }
    return diagnostics.items
  }
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomBytes(4).toString('hex')}.tmp`,
  )
  // Only a temp file this call created may be removed; an existing one belongs to another writer.
  let created = false
  try {
    const mode = await stat(target).then(
      (stats) => stats.mode & 0o7777,
      () => undefined,
    )
    const handle = await open(temp, 'wx')
    created = true
    try {
      await handle.writeFile(text)
    } finally {
      await handle.close()
    }
    if (mode !== undefined) await chmod(temp, mode)
    await rename(temp, target)
  } catch (error) {
    if (created) await rm(temp, { force: true }).catch(() => undefined)
    diagnostics.report('HS5301', { file, reason: errorCode(error) }, { file })
  }
  return diagnostics.items
}

export async function writeLocks(
  root: string,
  updates: readonly LockUpdate[],
  options: { frozen?: boolean } = {},
): Promise<ProjectDiagnostic[]> {
  const diagnostics = new ProjectDiagnostics()
  for (const update of updates) {
    if (options.frozen) diagnostics.report('HS5302', { file: update.path }, { file: update.path })
    else diagnostics.items.push(...(await writeSource(root, update.path, update.text)))
  }
  return diagnostics.items
}
