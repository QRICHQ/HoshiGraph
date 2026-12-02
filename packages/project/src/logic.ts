import { readdir } from 'node:fs/promises'
import path from 'node:path'
import type { FunctionDefinition } from '@hoshigraph/core'
import { logicFunctions } from '@hoshigraph/plugin-sdk'
import type { PluginSchemas } from '@hoshigraph/script'
import { loadProjectModule } from './module'
import type { ProjectLoadOptions } from './types'

/** Top-level logic/*.ts exports provide script functions; imports remain module dependencies. */
export async function loadLogic(
  root: string,
  options: ProjectLoadOptions,
): Promise<{
  files?: string[]
  functions: Record<string, FunctionDefinition>
  schemas: PluginSchemas[]
}> {
  const directory = path.join(root, 'logic')
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    },
  )
  if (!entries) return { functions: {}, schemas: [] }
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
    const exports = await loadProjectModule(root, file, options)
    const definitions = logicFunctions(exports, file)
    Object.assign(functions, definitions)
    schemas.push({ id: `project_logic_${index}`, version: '0', functions: definitions })
  }
  return { files, functions, schemas }
}
