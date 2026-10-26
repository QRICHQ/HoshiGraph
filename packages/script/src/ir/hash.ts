/** Canonical JSON and one UTF-8 FNV-1a implementation shared by ids and signatures. */
import type { JsonValue } from './types'

export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] ?? null)}`)
    .join(',')}}`
}
export function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n
  const byte = (value: number): void => {
    hash = BigInt.asUintN(64, (hash ^ BigInt(value)) * 0x100000001b3n)
  }
  for (const char of text) {
    let cp = char.codePointAt(0) ?? 0
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd
    if (cp < 0x80) byte(cp)
    else if (cp < 0x800) {
      byte(0xc0 | (cp >> 6))
      byte(0x80 | (cp & 63))
    } else if (cp < 0x10000) {
      byte(0xe0 | (cp >> 12))
      byte(0x80 | ((cp >> 6) & 63))
      byte(0x80 | (cp & 63))
    } else {
      byte(0xf0 | (cp >> 18))
      byte(0x80 | ((cp >> 12) & 63))
      byte(0x80 | ((cp >> 6) & 63))
      byte(0x80 | (cp & 63))
    }
  }
  return hash.toString(16).padStart(16, '0')
}
