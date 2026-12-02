/** Regression tests for tree. */
import { expect, expectTypeOf, it } from 'vitest'
import { LineIndex, type ParseResult, parse, print, SyntaxNode, SyntaxToken } from '../index'
import { clean, descendants } from '../test-support'

it('freezes the green tree and keeps lazy red node caches, parents and UTF-16 ranges consistent', () => {
  const text = '\uFEFF# 开始\r\n😀 {$name}\r\n'
  const root = clean(text)
  expect(Object.isFrozen(root.green)).toBe(true)
  expect(root.children()).toBe(root.children())
  let end = 0
  for (const element of descendants(root)) {
    expect(Object.isFrozen(element.green)).toBe(true)
    expect(text.slice(element.range.start, element.range.end)).toBe(print(element))
    if (element instanceof SyntaxToken) {
      expect(element.offset).toBe(end)
      expect(element.parent).toBeInstanceOf(SyntaxNode)
      end = element.range.end
    }
  }
  expect(end).toBe(text.length)
})

it.each(['', 'a\nb', '\uFEFF😀\r\nx\ry\n', '\n\n'])(
  'round-trips LineIndex positions for %j',
  (text) => {
    const index = new LineIndex(text)
    for (let offset = 0; offset <= text.length; offset++) {
      expect(index.offsetAt(index.positionAt(offset))).toBe(offset)
    }
    expect(index.positionAt(-1)).toEqual({ line: 0, character: 0 })
    expect(index.offsetAt({ line: 999, character: 999 })).toBe(text.length)
  },
)

it('accepts only text in the public parse signature', () => {
  expectTypeOf(parse).parameters.toEqualTypeOf<[text: string]>()
  expectTypeOf(parse).returns.toEqualTypeOf<ParseResult>()
})
