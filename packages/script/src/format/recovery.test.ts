import { expect, it } from 'vitest'
import { formatProperties } from '../test-support'
import { format } from './index'

it('preserves the autocorrected structure when recovering malformed list items and blank lines', () => {
  const input = '＠a\n  -    \n'
  expect(format(input)).toEqual({ text: '@a\n    - \n', diagnostics: [] })
  formatProperties(input)
})

it('preserves F3 and F2 when reattaching comments at label boundaries', () => {
  const input = '＃ a\n // note\n# b\n'
  expect(format(input)).toEqual({ text: '# a\n// note\n# b\n', diagnostics: [] })
  formatProperties(input)
})

it.each([
  ['a hash inside a word', '第{b}#{/b}名'],
  ['a hyphen before text', '{b}-{/b}x'],
  ['a comma', '{b},{/b}'],
  ['a parenthesis', '{b}({/b}'],
])('preserves whitespace around punctuation used as list item text for %s', (_name, content) => {
  const input = `@choice\n    - ${content}\n`
  expect(format(input)).toEqual({ text: input, diagnostics: [] })
  formatProperties(input)
})
