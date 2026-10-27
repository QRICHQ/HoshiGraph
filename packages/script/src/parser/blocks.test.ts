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

it('D85：空行隔开的注释不移动，段落层级的缩进注释归新段落', () => {
  const root = cleanReviewed(
    '# first\n// previous\n\n// next\n# second\n  // indented\n# third\n// end\n\n# fourth',
  )
  const comments = descendants(root, 'CommentLine')
  expect(comments.map((comment) => print(comment.parent ?? root))).toEqual([
    '# first\n// previous\n',
    '\n// next\n# second\n',
    '  // indented\n# third\n// end\n',
    '  // indented\n# third\n// end\n',
  ])
})

it.each(['# next', '## next'])('D85：列一和列四的段落层级注释都归入 %s', (label) => {
  const text = `# first\n@end\n\n // column one\n    // column four\n${label}\n@end\n`
  const root = cleanReviewed(text)
  const section = find(
    root,
    label.startsWith('##') ? 'LocalSection' : 'GlobalSection',
    `\n // column one\n    // column four\n${label}\n@end\n`,
  )
  for (const comment of descendants(root, 'CommentLine')) expect(comment.parent).toBe(section)
})

it('D85：仍在块层级的列四注释不移入下一段落', () => {
  const root = cleanReviewed('# first\n@nvl\n    text\n    // block tail\n# next\n@end\n')
  const comment = descendants(root, 'CommentLine')[0]
  expect(comment?.parent?.kind).toBe('Block')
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

it.each([
  ['\n', false],
  ['\r\n', false],
  ['\n', true],
  ['\r\n', true],
] as const)('注释提前进入后续代码打开的块，空行跟随注释：%j，空行 %s', (newline, blanks) => {
  const lines = blanks ? ['@if x', '', '// note', '', '    -> a'] : ['@if x', '// note', '    -> a']
  const root = cleanReviewed(lines.join(newline))
  const block = nodes(root, 'Block')[0]
  expect(block?.parent?.kind).toBe('CommandLine')
  expect(block?.children().map((child) => child.kind)).toEqual([
    ...(blanks ? ['BlankLine'] : []),
    'CommentLine',
    ...(blanks ? ['BlankLine'] : []),
    'JumpLine',
  ])
  expect(nodes(root, 'ErrorBlock')).toHaveLength(0)
})

it('中间列注释不弹出选项块，也不替代前一个代码行', () => {
  const root = cleanReviewed(
    '@choice\n    - a\n        $ x = 1\n  // note\n    @on timeout\n        -> a\n    // tail\n-> b',
  )
  const block = nodes(root, 'Block')[0]
  expect(nodes(root, 'CommentLine').map((comment) => comment.parent)).toEqual([block, block])
  expect(find(root, 'CommandLine', '    @on timeout\n        -> a\n').parent).toBe(block)
  expect(nodes(root, 'ErrorBlock')).toHaveLength(0)
})

it('只有更深注释时不打开块，文件末尾注释按现有帧归属', () => {
  for (const text of ['@cmd\n    // note\n@end', '@cmd\n    // note', 'hina:\n    // note']) {
    const root = cleanReviewed(text)
    expect(nodes(root, 'Block')).toHaveLength(0)
    expect(nodes(root, 'ErrorBlock')).toHaveLength(0)
    expect(nodes(root, 'SpeakerBlock')).toHaveLength(0)
    expect(nodes(root, 'CommentLine')[0]?.parent).toBe(root)
  }
  const root = cleanReviewed('# a\n@cmd\n    text\n    // end\n\n')
  expect(nodes(root, 'CommentLine')[0]?.parent?.kind).toBe('Block')
  expect(nodes(root, 'BlankLine')[0]?.parent?.kind).toBe('GlobalSection')
})

it('连续注释只向外归属，空行跟随下一条非空行', () => {
  const root = cleanReviewed('@a\n    text\n// outer\n\n    // inner\n\n@end')
  expect(nodes(root, 'CommentLine').map((comment) => comment.parent)).toEqual([root, root])
  expect(nodes(root, 'BlankLine').map((blank) => blank.parent)).toEqual([root, root])
})

it('注释和空行不推断缩进宽度，不产生缩进层级诊断', () => {
  const root = cleanReviewed('@a\n  // note\n   \n    @b\n       // deep\n    @c\n // end')
  expect(nodes(root, 'Block')).toHaveLength(1)
  for (const comment of nodes(root, 'CommentLine')) {
    expect(comment.children().some((child) => ['Block', 'ErrorBlock'].includes(child.kind))).toBe(
      false,
    )
  }
})

it('注释不遮住代码行的非法所有者和不一致回退诊断', () => {
  for (const [text, code, offending] of [
    ['text\n// note\n    -> a', DiagnosticCode.UnexpectedIndent, '    -> a'],
    [
      '@a\n    @b\n        text\n // note\n      wrong',
      DiagnosticCode.InconsistentIndent,
      '      wrong',
    ],
  ]) {
    const result = parse(text ?? '')
    expect(print(result)).toBe(text)
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([code])
    expect(result.diagnostics[0]?.range.start).toBe(text?.indexOf(offending ?? ''))
    for (const comment of nodes(result.root, 'CommentLine'))
      expect(nodes(comment, 'ErrorBlock')).toHaveLength(0)
  }
})

it('说话人块保留整行注释，其余符号行和转义注释仍是台词', () => {
  const root = cleanReviewed(
    'hina:\n// first\n    @show\n  // middle\n    \\// spoken\n    # label\n    $ call()\n    text // spoken\n    // end\n@end',
  )
  const block = nodes(root, 'Block')[0]
  expect(nodes(root, 'SpeakerBlock')).toHaveLength(1)
  expect(nodes(root, 'CommentLine')).toHaveLength(3)
  for (const comment of nodes(root, 'CommentLine')) expect(comment.parent).toBe(block)
  expect(nodes(root, 'BlockLine')).toHaveLength(5)
  expect(nodes(root, 'CommandLine')).toHaveLength(1)
  find(root, 'Text', 'text // spoken')
  find(root, 'Escape', '\\/')
})
