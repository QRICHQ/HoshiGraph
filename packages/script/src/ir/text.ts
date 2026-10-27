/** The sole schema text partition, shared by signatures and lock text metadata. */
import type { CommandSchema } from '../bind/registry'
import { canonicalJson, fnv1a64 } from './hash'
import type { IRValue, JsonValue } from './types'

export function textArguments(schema: CommandSchema): Set<string> {
  return new Set(
    Object.entries(schema.args ?? {})
      .filter(([, arg]) => arg.type === 'text')
      .map(([name]) => name),
  )
}
export function textItem(schema: CommandSchema): boolean {
  return schema.items?.label === 'text'
}
export function plainText(values: Record<string, IRValue>): string {
  const valueText = (value: IRValue): string => {
    if ('text' in value)
      return value.text
        .map((run) => ('text' in run ? run.text : 'expr' in run ? '{…}' : ''))
        .join('')
    if ('expr' in value) return '{…}'
    return ''
  }
  return Object.keys(values)
    .sort()
    .map((name) => valueText(values[name] as IRValue))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim()
}
export function textMetadata(
  values: Record<string, IRValue>,
  names: ReadonlySet<string>,
): { textHash?: string; text?: string } {
  const text = Object.fromEntries(Object.entries(values).filter(([name]) => names.has(name)))
  if (!Object.keys(text).length) return {}
  return {
    textHash: fnv1a64(canonicalJson(JSON.parse(JSON.stringify(text)) as JsonValue)),
    text: plainText(text),
  }
}
