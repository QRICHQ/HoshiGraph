/** Regression tests for expressions. */

import { expect, it } from 'vitest'
import { DiagnosticCode, parse, print, SyntaxNode } from '../index'
import { clean, cleanResult, cleanReviewed, descendants, find, kinds, nodes } from '../test-support'

it('表达式优先级、结合性及后缀结构', () => {
  const root = clean(
    '$ result = 1 + 2 * 3 == 7 and not false or x\n$ out = a ? b : c ? d : e\n$ obj.items[index].value += -f([1, 2], {k: true, other: null})',
  )
  const binary = descendants(root, 'BinaryExpression')
  expect(print(binary[0] ?? root)).toBe('1 + 2 * 3 == 7 and not false or x')
  expect(print(binary[1] ?? root)).toBe('1 + 2 * 3 == 7 and not false')
  expect(binary.some((item) => print(item) === '2 * 3')).toBe(true)
  expect(descendants(root, 'ConditionalExpression')).toHaveLength(2)
  expect(descendants(root, 'IndexExpression')).toHaveLength(1)
  expect(descendants(root, 'ArrayExpression')).toHaveLength(1)
  expect(descendants(root, 'ObjectExpression')).toHaveLength(1)
  expect(kinds('$ x = (a - b) / 2 % 3 <= 4 && !c || d != e')).toContain('ParenthesizedExpression')
  expect(kinds('$ x = key in object')).toContain('BinaryExpression')
})

it('Unicode 关键字前缀不会拆开标识符', () => {
  const root = cleanResult('$ x = not中文 + notebook + and中文 + or中文').root
  expect(nodes(root, 'UnaryExpression')).toHaveLength(0)
  expect(nodes(root, 'IdentifierExpression')).toHaveLength(5)
})

it('空值合并遵循 JS 的混用限制，括号可以消除歧义', () => {
  cleanResult('$ x = (a or b) ?? c\n$ x = a ?? (b and c)\n$ x = a ?? b ?? c')
  for (const text of ['$ x = a ?? b or c', '$ x = a and b ?? c', '$ x = a ?? b && c']) {
    const result = parse(text)
    expect(print(result)).toBe(text)
    expect(result.diagnostics.some((item) => item.code === DiagnosticCode.MixedCoalescing)).toBe(
      true,
    )
  }
})

it('R1：赋值、表达式与通用值的空白由共同父节点持有', () => {
  const source =
    '$ total = items[ index ] + f( true, - value )  \r\n@cmd at center coords=point( 1, 2 )'
  const root = cleanReviewed(source)
  const assignment = find(root, 'Assignment', 'total = items[ index ] + f( true, - value )')
  const index = find(root, 'IndexExpression', 'items[ index ]')
  const identifier = find(root, 'IdentifierExpression', 'index')
  expect(identifier.parent).toBe(index)
  expect(assignment.parent?.children().map((child) => child.kind)).toEqual([
    'Punctuation',
    'Whitespace',
    'Assignment',
    'Whitespace',
    'Newline',
  ])
  expect(index instanceof SyntaxNode && index.children().map((child) => child.kind)).toEqual([
    'IdentifierExpression',
    'Punctuation',
    'Whitespace',
    'IdentifierExpression',
    'Whitespace',
    'Punctuation',
  ])
  find(root, 'LiteralExpression', 'true')
  find(root, 'UnaryExpression', '- value')
  find(root, 'PrepositionArgument', 'at center')
  find(root, 'CallValue', 'point( 1, 2 )')
  for (const element of descendants(root)) {
    expect(source.slice(element.range.start, element.range.end)).toBe(print(element))
  }
})

it('R1：缺失表达式的零宽 Error 不会遮住非行级节点的尾部空白', () => {
  const text = '@if not   \n$ value =   \n@cmd at   \n'
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics.length).toBeGreaterThan(0)
  find(result.root, 'UnaryExpression', 'not')
  find(result.root, 'Assignment', 'value =')
  find(result.root, 'PrepositionArgument', 'at')
})

it('R3：表达式字面量使用 Keyword，词形运算符仍使用 Operator', () => {
  const root = cleanReviewed('$ x = true and not false or null in values\n@cmd true false null')
  expect(descendants(root, 'Keyword').map(print)).toEqual(['true', 'false', 'null'])
  expect(descendants(root, 'Operator').map(print)).toEqual(['=', 'and', 'not', 'or', 'in'])
  const command = descendants(root, 'CommandLine')[0]
  expect(command instanceof SyntaxNode && descendants(command, 'Identifier').map(print)).toEqual([
    'cmd',
    'true',
    'false',
    'null',
  ])
})

it.each(['$', '@set'])('调用语句与赋值节点区分并保持紧区间：%s', (prefix) => {
  const root = cleanReviewed(`${prefix} give("灯泡")  // tail\n${prefix} obj.items[0] += 1`)
  const call = nodes(root, 'CallStatement')[0]
  expect(call?.children().map((child) => child.kind)).toEqual(['CallExpression'])
  expect(call && print(call)).toBe('give("灯泡")')
  expect(nodes(root, 'Assignment')).toHaveLength(1)
  expect(call?.parent?.children().map((child) => child.kind)).toEqual([
    'Punctuation',
    ...(prefix === '@set' ? ['Identifier'] : []),
    'Whitespace',
    'CallStatement',
    'Whitespace',
    'Comment',
    'Newline',
  ])
})

it.each(['$ value + 1', '@set value', '$', '@set'])(
  '无赋值运算符的非法语句仍使用调用语句节点：%s',
  (text) => {
    const result = parse(text)
    expect(print(result)).toBe(text)
    expect(nodes(result.root, 'CallStatement')).toHaveLength(1)
    expect(nodes(result.root, 'Assignment')).toHaveLength(0)
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      DiagnosticCode.ExpectedSyntax,
    ])
  },
)
