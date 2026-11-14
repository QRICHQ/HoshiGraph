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
