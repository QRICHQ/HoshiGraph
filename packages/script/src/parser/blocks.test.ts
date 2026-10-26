/** Regression tests for blocks. */

import { expect, it } from 'vitest'
import { DiagnosticCode, debugDump, parse, print, SyntaxNode, SyntaxToken } from '../index'
import {
  clean,
  cleanResult,
  cleanReviewed,
  descendants,
  find,
  fixtures,
  nodes,
  validRanges,
} from '../test-support'

it('围栏中的行不进行词法分类', () => {
  const root = clean('@chart\n    ```chart\n    @ $ { [\n\t＃garbage\n    ```\n@end')
  const raw = descendants(root, 'RawBlock')[0]
  expect(raw).toBeDefined()
  expect(descendants(raw ?? root, 'CommandLine')).toHaveLength(0)
  expect(descendants(raw ?? root, 'RawText')).toHaveLength(3)
})

it.each([
  ['@chart\n    ```\n    $ garbage\n@end', DiagnosticCode.UnclosedFence],
  ['```\n@raw\n```', DiagnosticCode.UnexpectedFence],
  ['text\n    deeper', DiagnosticCode.UnexpectedIndent],
  ['@a\n    @b\n        text\n      wrong\nend', DiagnosticCode.InconsistentIndent],
  ['@a\n    # nested', DiagnosticCode.NestedLabel],
  ['## orphan', DiagnosticCode.OrphanLocalSection],
])('恢复：%s', (text, code) => {
  validRanges(text)
  expect(parse(text).diagnostics.map((item) => item.code)).toContain(code)
})

it('空行跟随下一行，列零注释退出所有缩进块', () => {
  const root = clean('# start\n@choice\n    - a\n        text\n\n    - b\n// return\n\n@end')
  const items = descendants(root, 'ListItem')
  expect(descendants(items[0] ?? root, 'BlankLine')).toHaveLength(0)
  const comment = descendants(root, 'CommentLine')[0]
  expect(comment?.parent?.kind).toBe('GlobalSection')
  const blank = descendants(root, 'BlankLine')[0]
  expect(blank?.parent?.kind).toBe('Block')
  expect(blank?.parent?.parent?.kind).toBe('CommandLine')
  const fixture = fixtures.find((item) => item.name.startsWith('01-'))
  const sample = clean(fixture?.text ?? '')
  const returnComment = descendants(sample, 'CommentLine').find((item) =>
    print(item).includes('走到段落末尾'),
  )
  expect(returnComment?.parent?.kind).toBe('GlobalSection')
  expect(print(returnComment?.parent ?? sample)).toMatch(/^\s*# rain_event/)
})

it('空白夹在不一致回退之前仍然报告实际错误行', () => {
  const text = '@a\n    @b\n        text\n\n      wrong'
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics.some((item) => item.message.includes('nearest shallower level'))).toBe(
    true,
  )
  const wrong = nodes(result.root, 'TextLine').find((item) => print(item).includes('wrong'))
  expect(wrong?.parent?.parent?.kind).toBe('CommandLine')
  expect(wrong?.parent?.parent && print(wrong.parent.parent)).toMatch(/^@a/)
})

it('空行跟随下一段或局部段落，行尾空白使用独立 trivia', () => {
  const text = '# a\ntext  \n\n# b\n\n## c\nend\n'
  const root = cleanResult(text).root
  const blank = nodes(root, 'BlankLine')
  expect(blank).toHaveLength(2)
  expect(blank.map((item) => item.parent?.kind).sort()).toEqual(['GlobalSection', 'LocalSection'])
  expect(debugDump(root)).toContain('Whitespace@8..10 "  "')
})

it.each(['# next', '## next'])('R5：紧贴 %s 的列零注释及前方空行随段落移动', (label) => {
  const text = `# first\ntext\n\n// 说明一\n// 说明二\n${label}\nbody`
  const root = cleanReviewed(text)
  const section = find(
    root,
    label.startsWith('##') ? 'LocalSection' : 'GlobalSection',
    `\n// 说明一\n// 说明二\n${label}\nbody`,
  )
  expect(section instanceof SyntaxNode && section.children().map((child) => child.kind)).toEqual([
    'BlankLine',
    'CommentLine',
    'CommentLine',
    'LabelLine',
    'TextLine',
  ])
  for (const comment of descendants(root, 'CommentLine')) expect(comment.parent).toBe(section)
})

it('R5：从文件头及前一个局部段落收取相邻注释，BOM 留在文件根', () => {
  const root = cleanReviewed('\uFEFF\n// 首段说明\n# first\n## local\ntext\n\n// 下段说明\n# next')
  expect(root.children()[0]?.kind).toBe('Bom')
  expect(root.children()[1]?.kind).toBe('GlobalSection')
  expect(descendants(root, 'CommentLine').map((comment) => comment.parent?.kind)).toEqual([
    'GlobalSection',
    'GlobalSection',
  ])
  find(root, 'LocalSection', '## local\ntext\n')
  find(root, 'GlobalSection', '\n// 下段说明\n# next')
})

it('R5：空行隔开的注释及带缩进的注释保持原归属', () => {
  const root = cleanReviewed(
    '# first\n// previous\n\n// next\n# second\n  // indented\n# third\n// end\n\n# fourth',
  )
  const comments = descendants(root, 'CommentLine')
  expect(comments.map((comment) => print(comment.parent ?? root))).toEqual([
    '# first\n// previous\n',
    '\n// next\n# second\n  // indented\n',
    '\n// next\n# second\n  // indented\n',
    '# third\n// end\n',
  ])
})

it('R6–R8：独立 CR、128 层上限及文件末尾空行归属保持不变', () => {
  const text = '# start\r@cmd\r    text\r\r\r'
  const root = cleanReviewed(text)
  for (const newline of descendants(root, 'Newline')) {
    expect(newline instanceof SyntaxToken && newline.text).toBe('\r')
  }
  for (const blank of descendants(root, 'BlankLine'))
    expect(blank.parent?.kind).toBe('GlobalSection')
  const nested = `$ x = ${'('.repeat(2000)}0${')'.repeat(2000)}`
  const result = parse(nested)
  expect(print(result)).toBe(nested)
  expect(
    result.diagnostics.filter((item) => item.code === DiagnosticCode.NestingLimit),
  ).toHaveLength(1)
})
