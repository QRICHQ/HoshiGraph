/** Variable editing (D177): how a value is edited and how an edited text becomes JSON again. */
import type { JsonValue } from '@hoshigraph/core'

export type ValueKind = 'bool' | 'number' | 'string' | 'json'

/** The declared default decides the editor; a `null` default falls back to the current value. */
export function kindOf(declared: JsonValue | undefined, current: JsonValue | undefined): ValueKind {
  const sample = declared === null || declared === undefined ? current : declared
  if (typeof sample === 'boolean') return 'bool'
  if (typeof sample === 'number') return 'number'
  if (typeof sample === 'string') return 'string'
  return 'json'
}

export function formatValue(kind: ValueKind, value: JsonValue | undefined): string {
  if (kind === 'string') return typeof value === 'string' ? value : ''
  if (kind === 'number') return typeof value === 'number' ? String(value) : ''
  // Objects and arrays are edited in a textarea, so indent them.
  return value !== null && typeof value === 'object'
    ? JSON.stringify(value, null, 2)
    : JSON.stringify(value ?? null)
}

export type Parsed = { ok: true; value: JsonValue } | { ok: false; error: string }

export function parseValue(kind: ValueKind, text: string): Parsed {
  switch (kind) {
    case 'bool':
      return text === 'true' || text === 'false'
        ? { ok: true, value: text === 'true' }
        : { ok: false, error: '需要 true 或 false' }
    case 'string':
      return { ok: true, value: text }
    case 'number': {
      const value = Number(text)
      return text.trim() !== '' && Number.isFinite(value)
        ? { ok: true, value }
        : { ok: false, error: '需要数字' }
    }
    case 'json':
      try {
        return { ok: true, value: JSON.parse(text) as JsonValue }
      } catch {
        return { ok: false, error: 'JSON 格式错误' }
      }
  }
}

/** Preset names map to `.hoshi/presets/<name>.yaml`; the dev server accepts the same set. */
export const PRESET_NAME: RegExp = /^[A-Za-z0-9_-]+$/
