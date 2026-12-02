import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from '../parser/parse'
import { fixtures, formatProperties } from '../test-support'
import { fingerprint } from './fingerprint'
import { format, preserveStructure } from './index'

it.each(fixtures)('preserves every byte of stress fixture $name', ({ text }) => {
  expect(format(text)).toEqual({ text, diagnostics: [] })
})

it('restores the canonical first fixture from its messy variant with BOM, CRLF and both kinds of automatic fix', () => {
  const messy = readFileSync(
    new URL('./__fixtures__/01-galgame-messy.hoshi', import.meta.url),
    'utf8',
  )
  const sample = fixtures.find((f) => f.name === '01-galgame-main')
  expect(sample).toBeDefined()
  expect(format(messy)).toEqual({ text: sample?.text, diagnostics: [] })
  formatProperties(messy)
})

it.each([
  ['trailing whitespace', '@cmd   \ntext   \n', '@cmd\ntext\n'],
  [
    'spacing before trailing comments and the original comment text',
    '@cmd    a\t   // keep   \n',
    '@cmd a\t   // keep   \n',
  ],
  [
    'leading syntax markers',
    '#start\n##local\n$x+=1\n->end\n@choice\n  -   A\n',
    '# start\n## local\n$ x += 1\n-> end\n@choice\n    - A\n',
  ],
  [
    'unknown plugin arguments and prepositions',
    '@unknown.plugin   a   b    with   fade( 1s )\n',
    '@unknown.plugin a b with fade(1s)\n',
  ],
  [
    'modifier delimiters and expression spacing',
    '@cmd   [ if  x>1 ]   [ once ]\n',
    '@cmd [if x > 1] [once]\n',
  ],
  [
    'equals signs in state properties',
    '@state\n  x=1\n@persistent\n  y  =  2\n',
    '@state\n    x = 1\n@persistent\n    y = 2\n',
  ],
  [
    'property equals signs under different immediate owners',
    '@state\n  @unknown\n    x = 1\n',
    '@state\n    @unknown\n        x=1\n',
  ],
  ['for clause components', '@for   x   in   ([ 1,  2 ])\n', '@for x in ([1, 2])\n'],
  [
    'binary and ternary expressions in assignments',
    '$ x= a+2>3?4:5\n',
    '$ x = a + 2 > 3 ? 4 : 5\n',
  ],
  ['spacing after unary not', '$x=not   a\n', '$ x = not a\n'],
  ['existing separation after unary minus', '$x=-   1\n$y=-1\n', '$ x = - 1\n$ y = -1\n'],
  [
    'existing separation after unary exclamation marks',
    '$x=!   a\n$y=!a\n',
    '$ x = ! a\n$ y = !a\n',
  ],
  ['expression delimiters', '$x=( f ( 1,  2 )[ 0 ] )\n', '$ x = (f(1, 2)[0])\n'],
  [
    'value lists, calls and expression parentheses',
    '@cmd [ 1,2 ] fade( 1s ) $( a+1 )\n',
    '@cmd [1,2] fade(1s) $(a + 1)\n',
  ],
  ['label parameter parentheses', '# f ( a,  b )\n', '# f(a, b)\n'],
  [
    'object literals and empty objects',
    '$x={a :1,b:  2}\n$y={  }\n',
    '$ x = { a: 1,b: 2 }\n$ y = {}\n',
  ],
  [
    'spacing in comma-separated groups',
    '@cmd polygon(120 ,200,   260 ,190)\n',
    '@cmd polygon(120,200, 260,190)\n',
  ],
  [
    'speaker attributes, display names, motions and colons',
    'hina.smile   as   "Name"   ~jump :   text\n',
    'hina.smile as "Name" ~jump: text\n',
  ],
  ['whitespace after a fullwidth colon', 'hina：   中文\n', 'hina：中文\n'],
  ['literal commas in text', 'hina:   ,\n', 'hina: ,\n'],
  [
    'speaker block line endings and local prefixes',
    'hina:   \n  .blush   ~jump    text\n',
    'hina:\n    .blush ~jump text\n',
  ],
  [
    'inline tags, interpolation, motions and commands',
    '文{w= 0.5}字{$ a+1}{~nod( )}{@flash   red   0.1s}\n',
    '文{w=0.5}字{$a + 1}{~nod()}{@flash red 0.1s}\n',
  ],
  [
    'unchanged text, strings and tags inside strings',
    '@cmd   " a  {$ x+1}  "\ntext  text\n',
    '@cmd " a  {$ x+1}  "\ntext  text\n',
  ],
  [
    'comments that open a block early',
    '@if x\n// first\n  -> a\n',
    '@if x\n    // first\n    -> a\n',
  ],
  [
    'column-two comments attached to later block code',
    '@choice\n    - A\n        -> x\n  // between\n    @on timeout\n        -> y\n',
    '@choice\n    - A\n        -> x\n    // between\n    @on timeout\n        -> y\n',
  ],
  ['at most two top-level blank lines', '\n\n@a\n\n\n\n\n@b\n\n\n', '@a\n\n\n@b\n'],
  [
    'leading blank lines and a single unindented blank line inside a block',
    '@a\n\n\n  @b\n  \n\n\n  @c\n',
    '@a\n    @b\n\n    @c\n',
  ],
  ['LF line endings, BOM removal and a final newline', '\ufeff@a\r\n@b\r@c', '@a\n@b\n@c\n'],
  ['empty input', '', ''],
  ['whitespace-only input', '\ufeff \r\n\t\r\n', ''],
  ['HS1001 and HS1002 fixes before formatting', '＠a\n\t@b\n　　@c\n', '@a\n    @b\n    @c\n'],
] as const)('applies the formatting rule for %s', (_name, input, output) => {
  expect(format(input)).toEqual({ text: output, diagnostics: [] })
  formatProperties(input)
})

it.each([
  [
    'a rightward shift',
    '@raw\n  ```\n  hello  \n\n  world\n  ```\n',
    '@raw\n    ```\n    hello  \n\n    world\n    ```\n',
  ],
  [
    'a leftward shift',
    '@raw\n        ```\n          hello  \n\n        world\n        ```\n',
    '@raw\n    ```\n      hello  \n\n    world\n    ```\n',
  ],
  [
    'unchanged whitespace-only content lines',
    '@raw\n  ```\n  hello\n \n  world\n  ```\n',
    '@raw\n    ```\n    hello\n \n    world\n    ```\n',
  ],
  [
    'normalized line endings',
    '@raw\r\n    ```\r\n    hello\r\n    ```\r\n',
    '@raw\n    ```\n    hello\n    ```\n',
  ],
] as const)('formats the raw block for %s', (_name, input, output) => {
  expect(format(input)).toEqual({ text: output, diagnostics: [] })
  formatProperties(input)
})

it('preserves trailing spaces on unclosed string lines while formatting indentation and other lines', () => {
  const input = '@cmd\n  @say "broken   \n  @other   arg   \n'
  const result = format(input)
  expect(result.text).toBe('@cmd\n    @say "broken   \n    @other arg\n')
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS1009'])
  formatProperties(input)
})
it.each([
  ['HS1003', '@a\n        @b\n    @c   \n'],
  ['HS1004', 'text\n  @a   \n'],
  ['HS1005', '@a\n  # nested\n'],
  ['HS1006', '@raw\n  ```\n  hello\n'],
] as const)('preserves indentation throughout the file when it contains %s', (code, input) => {
  const result = format(input)
  expect(result.diagnostics.map((d) => d.code)).toContain(code)
  expect(result.text.split('\n').map((s) => /^ */.exec(s)?.[0])).toEqual(
    input.split('\n').map((s) => /^ */.exec(s)?.[0]),
  )
  formatProperties(input)
})
it('keeps original columns for unclosed raw blocks and for raw content too shallow to shift', () => {
  const input = '@raw\n        ```\n  not-enough\n@end\n'
  const result = format(input)
  expect(result.text).toBe(input)
  expect(result.diagnostics.map((d) => d.code)).toContain('HS1006')
})
it('keeps the entire raw block at its original column when tabs reach the fence but ASCII spaces cannot cover the shift', () => {
  const input = '@raw\n        ```\n\t\tx\n        ```\n'
  expect(format(input)).toEqual({ text: input, diagnostics: [] })
  formatProperties(input)
})
it('leaves HS4104 fixes unapplied in the formatter', () => {
  const input = '@shape rect(840，620)  \n@other   arg\n'
  expect(format(input).text).toBe('@shape rect(840，620)  \n@other arg\n')
})
it('distinguishes nodes and tokens in structural fingerprints while ignoring trivia and raw block column shifts', () => {
  expect(fingerprint(parse('@cmd - 1').root)).not.toBe(fingerprint(parse('@cmd -1').root))
  expect(fingerprint(parse('\ufeff\n@a   x\r\n').root)).toBe(fingerprint(parse('@a x\n').root))
  expect(fingerprint(parse('@raw\n  ```\n  x\n  ```').root)).toBe(
    fingerprint(parse('@raw\n    ```\n    x\n    ```\n').root),
  )
})
it('reports HS4001 at the first character and returns the original text when directly comparing different trees without test hooks', () => {
  const input = '@a'
  expect(preserveStructure(input, parse(input).root, parse('@b'))).toEqual({
    text: input,
    diagnostics: [
      expect.objectContaining({ code: 'HS4001', severity: 'error', range: { start: 0, end: 1 } }),
    ],
  })
  expect(preserveStructure('', parse('').root, parse('@b'))?.diagnostics[0]?.range).toEqual({
    start: 0,
    end: 0,
  })
})
