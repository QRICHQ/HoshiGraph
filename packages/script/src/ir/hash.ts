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
/** UTF-8 FNV-1a64, using two exact 32-bit limbs rather than a BigInt per byte. */
export function fnv1a64(text: string): string {
  let hi = 0xcbf29ce4,
    lo = 0x84222325
  const byte = (byte: number): void => {
    lo = (lo ^ byte) >>> 0
    const product = lo * 0x1b3
    hi = (hi * 0x1b3 + lo * 0x100 + Math.floor(product / 0x100000000)) >>> 0
    lo = product >>> 0
  }
  for (let i = 0; i < text.length; i++) {
    let cp = text.codePointAt(i) as number
    if (cp > 0xffff) i++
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
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0')
}
