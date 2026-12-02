import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ProjectDiagnostics } from './diagnostics'
import { errorCode } from './internal'
import type { ProjectDiagnostic } from './types'

export async function readSource(
  root: string,
  file: string,
  options: { optional?: boolean } = {},
): Promise<{ text?: string; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  let bytes: Uint8Array
  try {
    bytes = await readFile(path.resolve(root, file))
  } catch (error) {
    if (!options.optional || errorCode(error) !== 'ENOENT')
      diagnostics.report('HS5101', { file, reason: errorCode(error) }, { file })
    return { diagnostics: diagnostics.items }
  }
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
      diagnostics: [],
    }
  } catch {
    diagnostics.report('HS5101', { file, reason: 'not valid UTF-8' }, { file })
    return { diagnostics: diagnostics.items }
  }
}
