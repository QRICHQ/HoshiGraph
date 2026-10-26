/** Regression tests for values. */
import { expect, it } from 'vitest'
import { DiagnosticCode, parse, print } from '../index'
import { clean, cleanResult, cleanReviewed, descendants, find, nodes } from '../test-support'

it('通用参数的所有值形式及固定介词', () => {
  const root = clean(
    '@custom 日本語.foo bgm/night .local -40 1.3 1s 500ms 0.5s #f9a #ff99aa "第 {$night} 夜" fade(1s, -2) * $(a + 1) attrs=[smile, blush] at center with fade(1s) to right on hina as result from "x.yaml" in 0.8s',
  )
  expect(descendants(root, 'PrepositionArgument')).toHaveLength(7)
  expect(descendants(root, 'NamedArgument')).toHaveLength(1)
  expect(descendants(root, 'ListValue')).toHaveLength(1)
  expect(descendants(root, 'Interpolation')).toHaveLength(1)
  expect(descendants(root, 'ModifierGroup')).toHaveLength(0)
})

it('行尾修饰符与紧贴等号的列表值互不混淆', () => {
  const root = clean(
    '@say attrs=[smile] motions=[jump] [once] [if a and b] // 备注\n- 文本 \\[literal] [once]\n-> x [reset]',
  )
  expect(descendants(root, 'ListValue')).toHaveLength(2)
  expect(descendants(root, 'ModifierGroup')).toHaveLength(4)
  expect(descendants(root, 'Comment')).toHaveLength(1)
  expect(print(descendants(root, 'ListItem')[0] ?? root)).toContain('\\[literal]')
})

it('列表文本中的括号和撇号不改变尾部修饰符分类', () => {
  const root = cleanResult('- I\'m (thinking [once]\n- {$f("//")} text [if a[0] == 1]').root
  expect(nodes(root, 'ModifierGroup')).toHaveLength(2)
})

it('通用列表位置值与标签参数允许的空白', () => {
  const root = cleanResult(
    '@cmd [a, 2, f(3)] next\n# foo (a, b)\n-> $(a ? "one" : "two") [reset]',
  ).root
  expect(nodes(root, 'ListValue')).toHaveLength(1)
  expect(nodes(root, 'ParameterList')).toHaveLength(1)
  expect(nodes(root, 'ExpressionValue')).toHaveLength(1)
})

it.each([
  "@cmd 'value'",
  "@cmd name='value'",
  "@cmd f('value', 2)",
  "@cmd attrs=['value', 2]",
  "$ x = 'value'",
  "$ x = {'key': 1}",
  "$ x = f('value')",
  "$ x = ['value']",
  "@if 'value'",
  "@cmd value=$('value')",
  "text {$'value'}",
  "text {name='value'}",
  "@cmd 'missing",
  "@cmd 'escaped\\'quote'",
  "@cmd 'a // b' [once] // tail",
])('R6：单引号只生成 HS1011 与 Error：%s', (text) => {
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics.map((item) => item.code)).toEqual([DiagnosticCode.UnexpectedSyntax])
  expect(descendants(result.root, 'StringValue')).toHaveLength(0)
  const quote = text.indexOf("'")
  expect(result.diagnostics[0]?.range).toEqual({ start: quote, end: quote + 1 })
  expect(descendants(result.root, 'Error').some((error) => print(error).includes("'"))).toBe(true)
})

it('所有介词使用关键字，标志和路径仍使用值', () => {
  const root = cleanReviewed(
    '@cmd at center with fade(1s) to right on hina as result from file in 1s loop within in.path',
  )
  expect(descendants(root, 'Keyword').map(print)).toEqual([
    'at',
    'with',
    'to',
    'on',
    'as',
    'from',
    'in',
  ])
  find(root, 'Value', 'loop')
  find(root, 'Identifier', 'within')
  find(root, 'Path', 'in.path')
})

it('match 的直接列表项解析值并保留修饰符和尾注释', () => {
  const root = cleanReviewed(
    '@match result\n    - "a // b" [if ready] // note\n        -> a\n    - 3\n    - *\n    - kind.name\n    - fade(1s)\n    - $(x + 1)\n    - -2',
  )
  const items = nodes(root, 'ListItem').sort((a, b) => a.offset - b.offset)
  expect(items.map((item) => item.children()[3]?.kind)).toEqual([
    'Value',
    'Value',
    'Value',
    'Value',
    'CallValue',
    'ExpressionValue',
    'Value',
  ])
  find(root, 'StringValue', '"a // b"')
  find(root, 'Number', '3')
  find(root, 'Operator', '*')
  find(root, 'Number', '-2')
  expect(nodes(root, 'ModifierGroup')).toHaveLength(1)
  expect(descendants(root, 'Comment').map(print)).toEqual(['// note'])
  expect(items[0]?.children().at(-1)?.kind).toBe('Block')
})

it('match 值语法只依赖直接所有者，非法值保留错误', () => {
  const root = cleanReviewed(
    '@match result\n    - *\n        - "nested text"\n    @choice\n        - "choice text"',
  )
  expect(nodes(root, 'StringValue')).toHaveLength(0)
  find(root, 'Text', '"nested text"')
  find(root, 'Text', '"choice text"')
  const text = '@match result\n    - ? [once] // note'
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
    DiagnosticCode.ExpectedSyntax,
  ])
  expect(nodes(result.root, 'Error')).toHaveLength(1)
  expect(nodes(result.root, 'ModifierGroup')).toHaveLength(1)
})
