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

it('skips lexical classification for lines inside fences', () => {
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
])('recovers from %s', (text, code) => {
  validRanges(text)
  expect(parse(text).diagnostics.map((item) => item.code)).toContain(code)
})

it('attaches blank lines to the next line and exits all indented blocks at a column-zero comment', () => {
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

it('reports the actual line of an inconsistent dedent after intervening whitespace', () => {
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

it('attaches blank lines to the next global or local label and keeps trailing whitespace as separate trivia', () => {
  const text = '# a\ntext  \n\n# b\n\n## c\nend\n'
  const root = cleanResult(text).root
  const blank = nodes(root, 'BlankLine')
  expect(blank).toHaveLength(2)
  expect(blank.map((item) => item.parent?.kind).sort()).toEqual(['GlobalSection', 'LocalSection'])
  expect(debugDump(root)).toContain('Whitespace@8..10 "  "')
})

it.each(['# next', '## next'])(
  'moves adjacent column-zero comments and preceding blank lines with %s under R5',
  (label) => {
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
  },
)

it('collects adjacent comments from the file header and previous local label while keeping the BOM at the file root under R5', () => {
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

it('leaves blank-separated comments in place and attaches indented label-level comments to the new label under D85', () => {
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

it.each(['# next', '## next'])(
  'attaches label-level comments at columns one and four to %s under D85',
  (label) => {
    const text = `# first\n@end\n\n // column one\n    // column four\n${label}\n@end\n`
    const root = cleanReviewed(text)
    const section = find(
      root,
      label.startsWith('##') ? 'LocalSection' : 'GlobalSection',
      `\n // column one\n    // column four\n${label}\n@end\n`,
    )
    for (const comment of descendants(root, 'CommentLine')) expect(comment.parent).toBe(section)
  },
)

it('keeps column-four block-level comments out of the next label under D85', () => {
  const root = cleanReviewed('# first\n@nvl\n    text\n    // block tail\n# next\n@end\n')
  const comment = descendants(root, 'CommentLine')[0]
  expect(comment?.parent?.kind).toBe('Block')
})

it('preserves standalone CR handling, the 128-level limit and ownership of trailing blank lines under R6–R8', () => {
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
] as const)(
  'attaches comments to the block opened by later code and preceding blank lines to those comments for %j with blank=%s',
  (newline, blanks) => {
    const lines = blanks
      ? ['@if x', '', '// note', '', '    -> a']
      : ['@if x', '// note', '    -> a']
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
  },
)

it('keeps an option block open across an intermediate-column comment and retains the previous code line', () => {
  const root = cleanReviewed(
    '@choice\n    - a\n        $ x = 1\n  // note\n    @on timeout\n        -> a\n    // tail\n-> b',
  )
  const block = nodes(root, 'Block')[0]
  expect(nodes(root, 'CommentLine').map((comment) => comment.parent)).toEqual([block, block])
  expect(find(root, 'CommandLine', '    @on timeout\n        -> a\n').parent).toBe(block)
  expect(nodes(root, 'ErrorBlock')).toHaveLength(0)
})

it('opens no block for deeper comments alone and attaches trailing comments to existing frames', () => {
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

it('attaches successive comments only outward and blank lines to the next nonblank line', () => {
  const root = cleanReviewed('@a\n    text\n// outer\n\n    // inner\n\n@end')
  expect(nodes(root, 'CommentLine').map((comment) => comment.parent)).toEqual([root, root])
  expect(nodes(root, 'BlankLine').map((blank) => blank.parent)).toEqual([root, root])
})

it('excludes comments and blank lines from indentation width inference and level diagnostics', () => {
  const root = cleanReviewed('@a\n  // note\n   \n    @b\n       // deep\n    @c\n // end')
  expect(nodes(root, 'Block')).toHaveLength(1)
  for (const comment of nodes(root, 'CommentLine')) {
    expect(comment.children().some((child) => ['Block', 'ErrorBlock'].includes(child.kind))).toBe(
      false,
    )
  }
})

it('reports invalid code line owners and inconsistent dedents even after comments', () => {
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

it('preserves whole-line comments in speaker blocks and treats other symbol lines and escaped comments as dialogue', () => {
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
