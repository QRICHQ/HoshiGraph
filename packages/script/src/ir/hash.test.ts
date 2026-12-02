import { expect, it } from 'vitest'
import { canonicalJson, fnv1a64 } from '../index'

function reference(text: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(text))
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  return hash.toString(16).padStart(16, '0')
}
it.each([
  ['empty input', ''],
  ['ASCII', 'hello'],
  ['UTF-8 encoding boundaries', '\0\u007f\u0080\u07ff\u0800\uffff'],
  ['CJK and emoji', '中文😀'],
  ['an isolated high surrogate', '\ud800'],
  ['an isolated low surrogate', '\udfff'],
  ['separated surrogate halves', '\ud800x\udfff'],
  ['supplementary plane boundaries', '𐀀􏿿'],
])(
  'matches the BigInt reference bit for bit with the two-limb UTF-8 FNV-1a64 hash for %s',
  (_name, text) => {
    expect(fnv1a64(text)).toBe(reference(text))
  },
)
it("matches the recording's canonical JSON BigInt reference in script across lengths and character ranges", () => {
  const json = canonicalJson({
    effects: [{ spec: '中文😀', at: 0, duration: 0, fiber: 'f1', instance: 'i2' }],
    read: 1,
    diagnostic: null,
  })
  expect(fnv1a64(json)).toBe(reference(json))
  for (let length = 0; length < 256; length++) {
    const text = Array.from({ length }, (_, index) =>
      String.fromCodePoint((index * 7919 + length * 104729) % 0x110000),
    ).join('')
    expect(fnv1a64(text)).toBe(reference(text))
  }
})
