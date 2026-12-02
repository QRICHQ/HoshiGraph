import { readdir } from 'node:fs/promises'
import path from 'node:path'
import type { FunctionDefinition } from '@hoshigraph/core'
import { logicFunctions } from '@hoshigraph/plugin-sdk'
import type { PluginSchemas } from '@hoshigraph/script'
import { ProjectDiagnostics } from './diagnostics'
import { errorReason, relativePath } from './internal'
import { loadProjectModule } from './module'
import type { ProjectDiagnostic, ProjectLoadOptions } from './types'

/** Top-level logic/*.ts exports provide script functions; imports remain module dependencies. */
export async function loadLogic(
  root: string,
  options: ProjectLoadOptions,
): Promise<{
  diagnostics: ProjectDiagnostic[]
  files?: string[]
  functions: Record<string, FunctionDefinition>
  schemas: PluginSchemas[]
}> {
  const diagnostics = new ProjectDiagnostics()
  const directory = path.join(root, 'logic')
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined
      diagnostics.report(
        'HS5101',
        { file: 'logic', reason: error.code ?? 'UNKNOWN' },
        { file: 'logic' },
      )
      return undefined
    },
  )
  if (!entries) return { diagnostics: diagnostics.items, functions: {}, schemas: [] }
  const files = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.d.ts') &&
        !entry.name.startsWith('.'),
    )
    .map((entry) => path.join(directory, entry.name))
    .sort()
  const functions: Record<string, FunctionDefinition> = Object.create(null)
  const schemas: PluginSchemas[] = []
  for (const [index, file] of files.entries()) {
    try {
      const exports = await loadProjectModule(root, file, options)
      const definitions = logicFunctions(exports, file)
      Object.assign(functions, definitions)
      schemas.push({ id: `project_logic_${index}`, version: '0', functions: definitions })
    } catch (error) {
      diagnostics.report(
        'HS5109',
        { reason: errorReason(error, root) },
        { file: relativePath(root, file) },
      )
    }
  }
  return { diagnostics: diagnostics.items, files, functions, schemas }
}
