import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { type StatePreset, validatePreset } from '@hoshigraph/core'
import { parseDocument, stringify } from 'yaml'

export function parsePreset(text: string): StatePreset {
  const doc = parseDocument(text, { uniqueKeys: true })
  if (doc.errors.length) throw new TypeError(doc.errors.map((error) => error.message).join('\n'))
  const value: unknown = doc.toJS({ maxAliasCount: 100 })
  validatePreset(value)
  return value
}
export function serializePreset(preset: StatePreset): string {
  validatePreset(preset)
  return stringify(preset)
}

export function presetPath(root: string, name: unknown): string {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(name))
    throw new TypeError('Preset name must contain only letters, numbers, underscores or hyphens')
  return path.join(root, '.hoshi', 'presets', `${name}.yaml`)
}

export async function readPreset(root: string, name: unknown): Promise<StatePreset> {
  return parsePreset(await readFile(presetPath(root, name), 'utf8'))
}

export async function listPresets(root: string): Promise<string[]> {
  try {
    return (await readdir(path.join(root, '.hoshi', 'presets')))
      .filter((name) => name.endsWith('.yaml'))
      .map((name) => name.slice(0, -5))
      .sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}
