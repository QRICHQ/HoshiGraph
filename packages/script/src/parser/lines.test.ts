/** Regression tests for lines. */

import { expect, it } from 'vitest'
import { DiagnosticCode, parse, print, SyntaxNode } from '../index'
import { clean, cleanResult, cleanReviewed, descendants, find, kinds, nodes } from '../test-support'

it.each([
  ['a custom command', '@custom foo', 'CommandLine'],
  ['a state call', '$ f()', 'StateLine'],
  ['a local jump', '-> .local', 'JumpLine'],
  ['a spaced list marker', '- 选择', 'ListItem'],
  ['a line comment', '// 说明', 'CommentLine'],
  ['an escaped command marker', '\\@原样', 'EscapedLine'],
  ['an unspaced hyphen', '-不是选项', 'TextLine'],
  ['plain text', '普通文本', 'TextLine'],
  ['an empty line', '\n', 'BlankLine'],
  ['a local section', '# global(a, b)\n## local', 'LocalSection'],
] as const)('classifies %s', (_name, text, kind) => {
  expect(kinds(text)).toContain(kind)
})

it('preserves text in default and quoted branches of ordinary list items', () => {
  const root = clean('@choice\n    - *\n    - "lent"')
  expect(descendants(root, 'ListItem')).toHaveLength(2)
  expect(descendants(root, 'StringValue')).toHaveLength(0)
})

it('classifies properties from text and parses expressions in state and persistent', () => {
  const root = clean(
    '@unknown\n    area = rect(1, 2)\n    other=$(a ? 1 : 2)\n    \\name=value\n@state\n    好感度 = 1 + 2 * 3\n@persistent\n    endings = {good: true}',
  )
  expect(descendants(root, 'PropertyLine')).toHaveLength(4)
  expect(descendants(root, 'ObjectExpression')).toHaveLength(1)
  expect(descendants(root, 'EscapedLine')).toHaveLength(1)
  expect(kinds('key=value')).not.toContain('PropertyLine')
})

it('parses built-in expression headers and standalone if/elif/else', () => {
  const root = clean(
    '@if a + 1 > 2\n@elif b\n@else\n@match a\n@for v in visitors.nights[night]\n@set a += 1',
  )
  expect(descendants(root, 'CommandLine')).toHaveLength(6)
  expect(descendants(root, 'ForClause')).toHaveLength(1)
  expect(descendants(root, 'Assignment')).toHaveLength(1)
})

it.each([
  ['attributes and motions', 'hina.angry ~shake(strong) ~anger: …'],
  ['a display name and motion', 'hina as "？？？" ~peek: …'],
  ['a quoted speaker', '"路人": …'],
  ['a fullwidth colon', '时间：晚上八点'],
])('parses candidate dialogue for %s', (_name, text) => {
  expect(kinds(text)).toContain('SpeakerPrefix')
})

it('treats speaker block content as text and preserves leading attributes and actions', () => {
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

it('recognizes candidate speakers and block prefixes with nested action arguments', () => {
  const root = cleanResult(
    'hina ~shake(scale(2), "a:b"): text\nhina:\n    .smile ~shake(scale(2)) text',
  ).root
  expect(nodes(root, 'SpeakerPrefix')).toHaveLength(2)
  expect(nodes(root, 'BlockPrefix')).toHaveLength(1)
  expect(nodes(cleanResult('hina~shake: text').root, 'SpeakerPrefix')).toHaveLength(0)
})

it('keeps for clauses and block prefix ranges tight while preserving line boundaries and string content under R1', () => {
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

it('places DisplayName alongside Attribute and Action and accepts the character name "as" under R2', () => {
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

it('separates whitespace after the speaker prefix from text and treats empty content as ordinary dialogue', () => {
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

it('classifies loop in as a keyword and expression members as identifiers', () => {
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

it('parses qualified command names as single paths and uses generic arguments in both inline and standalone commands', () => {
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
  'accepts only one dot between identifiers in qualified command names for %s',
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
