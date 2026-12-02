/** Regression tests for inline. */

import { expect, it } from 'vitest'
import { DiagnosticCode, debugDump, parse, print } from '../index'
import { clean, cleanResult, cleanReviewed, descendants, nodes } from '../test-support'

it('parses inline tags in narration, escaped lines, list text and strings', () => {
  const content = '{{文字}} {b}好{/b} {$a + 1} {~shake(strong)} {@flash red 0.1s} {color=#f9a}'
  for (const text of [content, `\\${content}`, `- ${content}`, `@say "${content}"`]) {
    const root = clean(text)
    expect(descendants(root, 'InlineTag')).toHaveLength(2)
    expect(descendants(root, 'ClosingTag')).toHaveLength(1)
    expect(descendants(root, 'Interpolation')).toHaveLength(1)
    expect(descendants(root, 'InlineAction')).toHaveLength(1)
    expect(descendants(root, 'InlineCommand')).toHaveLength(1)
  }
  expect(parse('text {broken').diagnostics[0]?.code).toBe(DiagnosticCode.UnclosedTag)
  expect(print(parse('text {broken'))).toBe('text {broken')
})

it('preserves URLs in text and quotes and requires whitespace before non-text comments', () => {
  const root = clean(
    'https://example.com // text\n\\@ https://example.com // text\n@say "https://example.com // string" // comment',
  )
  expect(descendants(root, 'Comment')).toHaveLength(1)
  expect(print(descendants(root, 'TextLine')[0] ?? root)).toContain('// text')
})

it('keeps an outer string open across quotes and comments inside embedded interpolation', () => {
  const text = '@say "{$f("a // b", {key: "}"})} end" [once] // tail'
  const result = cleanResult(text)
  expect(nodes(result.root, 'Interpolation')).toHaveLength(1)
  expect(nodes(result.root, 'ModifierGroup')).toHaveLength(1)
  expect(debugDump(result.root)).toContain('"// tail"')
})

it('accepts apostrophes in text and double quotes and recovers from single quote errors before the next line under R6', () => {
  cleanReviewed("I'm here\n- I'm here\n@say \"I'm here\"")
  const root = parse("@cmd 'missing\n@end").root
  expect(descendants(root, 'CommandLine')).toHaveLength(2)
})
