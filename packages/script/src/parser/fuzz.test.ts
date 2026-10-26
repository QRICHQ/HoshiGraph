/** Regression tests for fuzz. */
import { expect, it } from 'vitest'
import { LineIndex, parse, print } from '../index'
import { fixtures, randomGenerator, validRanges } from '../test-support'

it('种子化 fuzz：2500 次字符及行变异，永不抛出且无损', () => {
  const seed = 0x48534849
  const random = randomGenerator(seed)
  const integer = (max: number): number => Math.floor(random() * max)
  const garbage = [
    '{',
    '[',
    '(',
    '"',
    '@',
    '$',
    '#',
    '-',
    '\t',
    '　',
    '\u0000',
    '\uD800',
    '\uDC00',
    '\r',
    '\n',
    '＠',
    '\\',
    '😀',
  ]
  const corpus = [
    ...fixtures.map((fixture) => fixture.text),
    '@if x\n// note\n    -> a',
    '@choice\n    - a\n  // note\n    @on timeout\n        -> a',
    '@a\n    text\n// outer\n\n    // inner\n@end',
    'hina:\r\n// note\r\n    \\// text\r\n    // end',
    '@cmd\n    // end',
    'hina: 那个……\n$ give("灯泡")\n@set give("灯泡")',
    '@for item in items\n    @room.hotspot door with fade(1s)',
    'text {@room.hotspot door}\n@core.match x\n    - text',
    '@match x\n    - "a // b" [once] // note\n    - 3\n    - *',
  ]
  for (let iteration = 0; iteration < 2500; iteration++) {
    let text = corpus[iteration % corpus.length] ?? ''
    for (let mutation = 0, count = 1 + integer(12); mutation < count; mutation++) {
      const offset = integer(text.length + 1)
      const inserted = garbage[integer(garbage.length)] ?? '{'
      switch (integer(6)) {
        case 0:
          text = text.slice(0, offset) + text.slice(offset + 1 + integer(20))
          break
        case 1:
          text = text.slice(0, offset) + inserted + text.slice(offset)
          break
        case 2:
          text = text.slice(0, offset) + inserted + text.slice(offset + 1)
          break
        default: {
          const lines = text.split('\n')
          const line = integer(lines.length)
          const action = integer(3)
          if (action === 0) lines.splice(line, 1)
          else if (action === 1)
            lines.splice(line, 0, inserted + (lines[integer(lines.length)] ?? ''))
          else lines[line] = inserted.repeat(1 + integer(12))
          text = lines.join('\n')
        }
      }
    }
    try {
      validRanges(text)
    } catch (error) {
      throw new Error(`seed=${seed}, iteration=${iteration}, input=${JSON.stringify(text)}`, {
        cause: error,
      })
    }
  }
}, 30000)

it('任意 UTF-16、半截输入与深嵌套保持原样', () => {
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

it('纯乱码 fuzz 与长行没有隐藏的调用参数栈限制', () => {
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
