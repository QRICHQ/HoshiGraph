/** Regression tests for lines. */

import { expect, it } from 'vitest'
import { DiagnosticCode, parse, print, SyntaxNode } from '../index'
import { clean, cleanResult, cleanReviewed, descendants, find, kinds, nodes } from '../test-support'

it.each([
  ['@custom foo', 'CommandLine'],
  ['$ f()', 'StateLine'],
  ['-> .local', 'JumpLine'],
  ['- 选择', 'ListItem'],
  ['// 说明', 'CommentLine'],
  ['\\@原样', 'EscapedLine'],
  ['-不是选项', 'TextLine'],
  ['普通文本', 'TextLine'],
  ['\n', 'BlankLine'],
  ['# global(a, b)\n## local', 'LocalSection'],
] as const)('%s → %s', (text, kind) => {
  expect(kinds(text)).toContain(kind)
})

it('普通列表项默认分支和带引号分支保留文本', () => {
  const root = clean('@choice\n    - *\n    - "lent"')
  expect(descendants(root, 'ListItem')).toHaveLength(2)
  expect(descendants(root, 'StringValue')).toHaveLength(0)
})

it('属性由文本分类；state 和 persistent 使用表达式', () => {
  const root = clean(
    '@unknown\n    area = rect(1, 2)\n    other=$(a ? 1 : 2)\n    \\name=value\n@state\n    好感度 = 1 + 2 * 3\n@persistent\n    endings = {good: true}',
  )
  expect(descendants(root, 'PropertyLine')).toHaveLength(4)
  expect(descendants(root, 'ObjectExpression')).toHaveLength(1)
  expect(descendants(root, 'EscapedLine')).toHaveLength(1)
  expect(kinds('key=value')).not.toContain('PropertyLine')
})

it('内建表达式头部及独立的 if/elif/else', () => {
  const root = clean(
    '@if a + 1 > 2\n@elif b\n@else\n@match a\n@for v in visitors.nights[night]\n@set a += 1',
  )
  expect(descendants(root, 'CommandLine')).toHaveLength(6)
  expect(descendants(root, 'ForClause')).toHaveLength(1)
  expect(descendants(root, 'Assignment')).toHaveLength(1)
})

it.each([
  'hina.angry ~shake(strong) ~anger: …',
  'hina as "？？？" ~peek: …',
  '"路人": …',
  '时间：晚上八点',
])('候选台词：%s', (text) => {
  expect(kinds(text)).toContain('SpeakerPrefix')
})

it('说话人块全部按文本处理，并保留行首属性与动作', () => {
  const root = clean(
    'hina:\n    前辈\n    .blush ~fidget 文本 // 仍是文本\n    @不是指令\n    #不是标签\n    {$a}',
  )
  expect(descendants(root, 'SpeakerBlock')).toHaveLength(1)
  expect(descendants(root, 'BlockLine')).toHaveLength(5)
  expect(descendants(root, 'BlockPrefix')).toHaveLength(1)
  expect(descendants(root, 'Comment')).toHaveLength(0)
  expect(descendants(root, 'CommandLine')).toHaveLength(0)
  expect(kinds('hina:\nnext')).not.toContain('SpeakerBlock')
})

it('嵌套动作参数仍然是候选说话人和块前缀', () => {
  const root = cleanResult(
    'hina ~shake(scale(2), "a:b"): text\nhina:\n    .smile ~shake(scale(2)) text',
  ).root
  expect(nodes(root, 'SpeakerPrefix')).toHaveLength(2)
  expect(nodes(root, 'BlockPrefix')).toHaveLength(1)
  expect(nodes(cleanResult('hina~shake: text').root, 'SpeakerPrefix')).toHaveLength(0)
})

it('R1：for 子句和块前缀区间紧凑，行边界及字符串内容保持原样', () => {
  const text = '@for v in visitors[ night ]  \nhina:\n    .blush ~shake( 2 ) 文本\n@say "  内容  "'
  const root = cleanReviewed(text)
  find(root, 'ForClause', 'v in visitors[ night ]')
  find(root, 'IndexExpression', 'visitors[ night ]')
  const prefix = find(root, 'BlockPrefix', '.blush ~shake( 2 )')
  expect(prefix.parent?.children().map((child) => child.kind)).toEqual([
    'Whitespace',
    'BlockPrefix',
    'Whitespace',
    'Text',
    'Newline',
  ])
  find(root, 'StringValue', '"  内容  "')
  find(root, 'Text', '  内容  ')
})

it('R2：DisplayName 与 Attribute、Action 平级，as 角色名不误判', () => {
  const root = cleanReviewed('hina.smile as "？？？" ~peek: 文本\nas: 内容\nas as "名字": 内容')
  const prefix = find(root, 'SpeakerPrefix', 'hina.smile as "？？？" ~peek:')
  expect(prefix instanceof SyntaxNode && prefix.children().map((child) => child.kind)).toEqual([
    'Identifier',
    'Attribute',
    'Whitespace',
    'DisplayName',
    'Whitespace',
    'Action',
    'Punctuation',
  ])
  const display = find(root, 'DisplayName', 'as "？？？"')
  expect(display.parent).toBe(prefix)
  expect(display instanceof SyntaxNode && display.children().map((child) => child.kind)).toEqual([
    'Keyword',
    'Whitespace',
    'StringValue',
  ])
  expect(descendants(root, 'DisplayName')).toHaveLength(2)
})

it('说话人前缀后的空白独立于文本，空内容仍为普通台词行', () => {
  const root = cleanReviewed('hina: 那个……\r\nhina:\t内容  \nhina:   ')
  const lines = nodes(root, 'TextLine').sort((a, b) => a.offset - b.offset)
  expect(lines[0]?.children().map((child) => child.kind)).toEqual([
    'SpeakerPrefix',
    'Whitespace',
    'Text',
    'Newline',
  ])
  expect(lines[1]?.children().map((child) => child.kind)).toEqual([
    'SpeakerPrefix',
    'Whitespace',
    'Text',
    'Whitespace',
    'Newline',
  ])
  expect(lines[2]?.children().map((child) => child.kind)).toEqual(['SpeakerPrefix', 'Whitespace'])
  expect(descendants(root, 'Text').map(print)).toEqual(['那个……', '内容'])
})

it('循环中的 in 是关键字，表达式成员仍是标识符', () => {
  const root = cleanReviewed('@for item in items.in')
  const clause = nodes(root, 'ForClause')[0]
  expect(clause?.children().map((child) => child.kind)).toEqual([
    'Identifier',
    'Whitespace',
    'Keyword',
    'Whitespace',
    'MemberExpression',
  ])
  find(root, 'Keyword', 'in')
  find(root, 'Identifier', 'in')
})

it('全称指令名为单个路径，行内外均使用通用参数', () => {
  const root = cleanReviewed(
    '@room.hotspot door\ntext {@room.hotspot door}\n@房间.热点\n@core.if true\n@core.set f()\n@core.for item\n@core.match result\n    - "text"\n@core.state\n    x = 1',
  )
  expect(descendants(root, 'Path').map(print)).toEqual([
    'room.hotspot',
    'room.hotspot',
    '房间.热点',
    'core.if',
    'core.set',
    'core.for',
    'core.match',
    'core.state',
  ])
  expect(nodes(root, 'Arguments')).toHaveLength(8)
  expect(nodes(root, 'ForClause')).toHaveLength(0)
  expect(nodes(root, 'CallStatement')).toHaveLength(0)
  expect(nodes(root, 'LiteralExpression')).toHaveLength(0)
  find(root, 'Text', '"text"')
  find(root, 'Value', '1')
})

it.each(['room.hotspot.extra', 'room/hotspot', 'room.', '.hotspot', 'room.1'])(
  '全称指令名只接受一层点分标识符：%s',
  (name) => {
    for (const text of [`@${name} door`, `text {@${name} door}`]) {
      const result = parse(text)
      expect(print(result)).toBe(text)
      expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
        DiagnosticCode.ExpectedSyntax,
      )
    }
  },
)
