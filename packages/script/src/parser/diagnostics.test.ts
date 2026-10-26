/** Regression tests for diagnostics. */

import { expect, it } from 'vitest'
import { DiagnosticCode, LineIndex, parse, print } from '../index'
import { clean, cleanResult, cleanReviewed, descendants, nodes, validRanges } from '../test-support'

it('错误行不吞下一行', () => {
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
])('诊断与 fix：%s', (text) => {
  const result = parse(text)
  validRanges(text)
  const fixes = result.diagnostics.flatMap((item) => (item.fix ? [item.fix] : []))
  expect(fixes).toHaveLength(1)
  const fix = fixes[0]
  if (!fix) return
  const corrected = text.slice(0, fix.range.start) + fix.newText + text.slice(fix.range.end)
  clean(corrected)
  expect(descendants(result.root).map((item) => item.kind)).toEqual(
    descendants(parse(corrected).root).map((item) => item.kind),
  )
})

it('全角标签头同一行只报一次，fix 修复所有全角符号', () => {
  const text = '＃ start\n＃＃ local\n#＃ next'
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics).toHaveLength(3)
  let corrected = text
  for (const diagnostic of [...result.diagnostics].reverse()) {
    const fix = diagnostic.fix
    expect(fix).toBeDefined()
    if (fix)
      corrected = corrected.slice(0, fix.range.start) + fix.newText + corrected.slice(fix.range.end)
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
])('语法错误保留剩余部分：%s', (text) => {
  const result = parse(text)
  expect(print(result)).toBe(text)
  if (text === '$ x = a.toString + b') expect(result.diagnostics).toEqual([])
  else expect(result.diagnostics.length).toBeGreaterThan(0)
})

it('行尾垃圾明确进入 Error 节点', () => {
  const result = parse('@cmd a=1 ???\n@end')
  expect(nodes(result.root, 'Error').some((item) => print(item).includes('??'))).toBe(true)
  expect(nodes(result.root, 'CommandLine')).toHaveLength(2)
})

it.each(['\n', '\r\n', '\r'])('R4：缩进诊断按行去重且保留回退原因（%j）', (newline) => {
  const text = ['@if a', '        x', '    y', ''].join(newline)
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics).toHaveLength(1)
  expect(result.diagnostics[0]).toMatchObject({
    code: DiagnosticCode.InconsistentIndent,
    message: 'Inconsistent indentation; recovered to the nearest shallower level',
    range: { start: text.indexOf('    y'), end: text.indexOf('y') },
  })
})

it('R4：同一行的 Tab、全角空格和全角标签符号合并修复', () => {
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
    if (fix)
      corrected = corrected.slice(0, fix.range.start) + fix.newText + corrected.slice(fix.range.end)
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
])('R4：HS1014 覆盖导致混用的运算符：%s', (text, operator) => {
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics).toHaveLength(1)
  expect(result.diagnostics[0]).toMatchObject({
    code: DiagnosticCode.MixedCoalescing,
    range: { start: text.indexOf(operator), end: text.indexOf(operator) + operator.length },
  })
})

it('R4：全部诊断代码都具有非空区间，半截行和空插值同样适用', () => {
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
