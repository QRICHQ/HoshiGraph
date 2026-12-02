/** Regression tests for fuzz. */
import { expect, it } from 'vitest'
import { LineIndex, parse, print } from '../index'
import { mutatedSources, validRanges } from '../test-support'

it('parses 2500 seeded character and line mutations losslessly without throwing', () => {
  const seed = 0x48534849
  let iteration = 0
  for (const text of mutatedSources(seed, 2500)) {
    try {
      validRanges(text)
    } catch (error) {
      throw new Error(`seed=${seed}, iteration=${iteration}, input=${JSON.stringify(text)}`, {
        cause: error,
      })
    }
    iteration++
  }
}, 30000)

it('preserves arbitrary UTF-16, truncated input and deeply nested structures', () => {
  for (const text of [
    '\u0000\uFFFF\uD800\uDC00',
    '@',
    '$',
    '#',
    '->',
    '@x a=',
    '@x "\\',
    '{',
    '\uFEFF',
    `$ x = ${'('.repeat(2000)}1${')'.repeat(2000)}`,
    `$ x = ${'a + '.repeat(2000)}a`,
    Array.from({ length: 300 }, (_, i) => `${' '.repeat(i)}@a`).join('\n'),
  ])
    validRanges(text)
})

it('handles random garbage and long lines without hitting a call argument stack limit', () => {
  let seed = 0x12345678
  const random = (): number => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return seed >>> 0
  }
  const alphabet = '@$#- \\r\\n\\t　{[()]}"/\\=+?a中😀\uD800\u0000'
    .replaceAll('\\r', '\r')
    .replaceAll('\\n', '\n')
    .replaceAll('\\t', '\t')
  for (let iteration = 0; iteration < 2000; iteration++) {
    const savedSeed = seed
    let text = ''
    for (let length = random() % 300; length > 0; length--)
      text += alphabet[random() % alphabet.length]
    const result = parse(text)
    expect(print(result), `seed=${savedSeed}`).toBe(text)
    const index = new LineIndex(text)
    const seen = new Set<string>()
    for (const diagnostic of result.diagnostics) {
      const key = `${index.positionAt(diagnostic.range.start).line}:${diagnostic.code}`
      expect(seen.has(key), `seed=${savedSeed}, ${key}`).toBe(false)
      seen.add(key)
      expect(diagnostic.range.start).toBeGreaterThanOrEqual(0)
      expect(diagnostic.range.end).toBeGreaterThan(diagnostic.range.start)
      expect(diagnostic.range.end).toBeLessThanOrEqual(text.length)
    }
  }
  const text = '{b}'.repeat(70000)
  expect(print(parse(text))).toBe(text)
})
