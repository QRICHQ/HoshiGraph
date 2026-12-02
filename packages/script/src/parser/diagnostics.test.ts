/** Regression tests for diagnostics. */

import { expect, it } from 'vitest'
import { applyFixes, DiagnosticCode, LineIndex, parse, print } from '../index'
import { clean, cleanResult, cleanReviewed, descendants, nodes, validRanges } from '../test-support'

it('recovers from an erroneous line without consuming the next one', () => {
  const root = parse('@bad name="broken\n@end\n$ a = (1 +\n-> next')
  expect(root.diagnostics.length).toBeGreaterThan(0)
  expect(descendants(root.root, 'CommandLine')).toHaveLength(2)
  expect(descendants(root.root, 'JumpLine')).toHaveLength(1)
  expect(print(root)).toBe('@bad name="broken\n@end\n$ a = (1 +\n-> next')
})

it.each([
  '＠cmd a',
  '＄ a = 1',
  '＃ start',
  '－> next',
  '－ choice',
  '@cmd\n\ttext',
  '@cmd\n　text',
])('reports the diagnostic and fix for %s', (text) => {
  const result = parse(text)
  validRanges(text)
  const fixes = result.diagnostics.flatMap((item) => (item.fix ? [item.fix] : []))
  expect(fixes).toHaveLength(1)
  const fix = fixes[0]
  if (!fix) return
  const corrected = applyFixes(text, [fix])
  clean(corrected)
  expect(descendants(result.root).map((item) => item.kind)).toEqual(
    descendants(parse(corrected).root).map((item) => item.kind),
  )
})

it('reports a fullwidth label header once per line and fixes every fullwidth symbol', () => {
  const text = '＃ start\n＃＃ local\n#＃ next'
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics).toHaveLength(3)
  let corrected = text
  for (const diagnostic of [...result.diagnostics].reverse()) {
    const fix = diagnostic.fix
    expect(fix).toBeDefined()
    if (fix) corrected = applyFixes(corrected, [fix])
  }
  const root = cleanResult(corrected).root
  expect(nodes(root, 'LocalSection')).toHaveLength(2)
  expect(nodes(result.root, 'LocalSection')).toHaveLength(2)
})

it.each([
  '@cmd at',
  '@cmd"text"',
  '@cmd color=#12345',
  '@cmd attrs= [x]',
  '$ x = a constructor b',
  '$ x = a.toString + b',
  '$ x = 1 = 2',
  '@cmd key = value',
  'text {~123}',
  '@cmd a=1 ???',
])('preserves the rest of the input after the syntax error in %s', (text) => {
  const result = parse(text)
  expect(print(result)).toBe(text)
  if (text === '$ x = a.toString + b') expect(result.diagnostics).toEqual([])
  else expect(result.diagnostics.length).toBeGreaterThan(0)
})

it('places trailing garbage in an Error node', () => {
  const result = parse('@cmd a=1 ???\n@end')
  expect(nodes(result.root, 'Error').some((item) => print(item).includes('??'))).toBe(true)
  expect(nodes(result.root, 'CommandLine')).toHaveLength(2)
})

it.each(['\n', '\r\n', '\r'])(
  'deduplicates indentation diagnostics per line and preserves the dedent reason under R4 for %j',
  (newline) => {
    const text = ['@if a', '        x', '    y', ''].join(newline)
    const result = parse(text)
    expect(print(result)).toBe(text)
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      code: DiagnosticCode.InconsistentIndent,
      message: 'Inconsistent indentation; recovered to the nearest shallower level',
      range: { start: text.indexOf('    y'), end: text.indexOf('y') },
    })
  },
)

it('combines fixes for a tab, fullwidth space and fullwidth label marker on one line under R4', () => {
  const text = '@cmd\n\t　\ttext\n＃ global\n＃＃ local'
  const result = parse(text)
  expect(result.diagnostics.map((item) => item.code)).toEqual([
    DiagnosticCode.IndentCharacter,
    DiagnosticCode.FullWidth,
    DiagnosticCode.FullWidth,
  ])
  let corrected = text
  for (const diagnostic of [...result.diagnostics].reverse()) {
    const fix = diagnostic.fix
    expect(fix).toBeDefined()
    if (fix) corrected = applyFixes(corrected, [fix])
  }
  expect(corrected).toBe('@cmd\n          text\n# global\n## local')
  cleanReviewed(corrected)
})

it.each([
  ['$ x = a ?? b or c', 'or'],
  ['$ x = a and b ?? c', '??'],
  ['$ x = a ?? b && c', '&&'],
  ['$ x = a ?? b && c && d', '&&'],
  ['@cmd value=$(a ?? b and c)', 'and'],
  ['文内 {$a ?? b || c}', '||'],
])(
  'locates HS1014 at the first operator that violates the R4 mixing rule in case %#',
  (text, operator) => {
    const result = parse(text)
    expect(print(result)).toBe(text)
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      code: DiagnosticCode.MixedCoalescing,
      range: { start: text.indexOf(operator), end: text.indexOf(operator) + operator.length },
    })
  },
)

it('gives every diagnostic code a nonempty range including truncated lines and empty interpolations under R4', () => {
  const inputs = [
    '＠cmd',
    '@cmd\n\ttext',
    '@if a\n        x\n    y\n',
    'text\n    text',
    '@cmd\n    # label',
    '@cmd\n    ```',
    '```\n```',
    '$',
    '@cmd "missing',
    'text {missing',
    "@cmd 'bad'",
    `$ x = ${'('.repeat(200)}0`,
    '## orphan',
    '$ x = a ?? b or c',
    '@',
    '#',
    '->',
    '@cmd a=',
    '{$}',
    '{@}',
    '{~}',
    '{name=}',
    '\n$\r\n$\r$',
    '',
  ]
  const codes = new Set<string>()
  for (const text of inputs) {
    const result = parse(text)
    expect(print(result)).toBe(text)
    const index = new LineIndex(text)
    const seen = new Set<string>()
    for (const diagnostic of result.diagnostics) {
      codes.add(diagnostic.code)
      expect(diagnostic.message).toMatch(/^[A-Z]/)
      expect(diagnostic.message).not.toMatch(/\p{Script=Han}/u)
      expect(diagnostic.range.start).toBeGreaterThanOrEqual(0)
      expect(diagnostic.range.end).toBeGreaterThan(diagnostic.range.start)
      expect(diagnostic.range.end).toBeLessThanOrEqual(text.length)
      const key = `${index.positionAt(diagnostic.range.start).line}:${diagnostic.code}`
      expect(seen.has(key), key).toBe(false)
      seen.add(key)
    }
  }
  expect([...codes].sort()).toEqual(
    Object.values(DiagnosticCode)
      .filter((code) => code.startsWith('HS1'))
      .sort(),
  )
})
