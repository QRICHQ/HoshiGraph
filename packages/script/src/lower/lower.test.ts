import { expect, it } from 'vitest'
import { parse } from '../parser/parse'
import { testEnvironment } from '../test-environment'
import { compiled, firstNode, semanticIR } from '../test-support'
import { lower } from './index'

it.each([
  ['narration', '雨落了下来。', '@say "雨落了下来。"'],
  [
    'speaker attributes and motion',
    'hina.smile ~jump: 台词',
    '@say "台词" speaker=hina attrs=[smile] motions=[jump]',
  ],
  ['a display name override', 'hina as "？？？": 台词', '@say "台词" speaker=hina name="？？？"'],
  ['compound assignment', '$ a += 1', '@set a += 1'],
  ['a function call', '$ give("灯泡")', '@set give("灯泡")'],
  ['a reset jump', '-> start [reset]', '@jump start [reset]'],
  [
    'a speaker block with local overrides',
    'hina:\n    一\n    .blush ~fidget 二\n    三',
    '@say "一" speaker=hina\n@say "二" speaker=hina attrs=[blush] motions=[fidget]\n@say "三" speaker=hina',
  ],
  ['an escaped command marker', '\\@转义', '@say "@转义"'],
  ['a quoted speaker name', '"路人": 台词', '@say "台词" name="路人"'],
  [
    'a speaker block with inherited and local attributes',
    'hina.smile as "？？？" ~jump:\n    一\n    .blush ~fidget 二',
    '@say "一" speaker=hina attrs=[smile] motions=[jump] name="？？？"\n@say "二" speaker=hina attrs=[blush] motions=[fidget] name="？？？"',
  ],
])('lowers shorthand and its expanded form to the same IR for %s', (_name, sugar, long) => {
  const prefix = '@state\n    a = 0\n# start\n'
  expect(semanticIR(compiled(prefix + sugar))).toEqual(semanticIR(compiled(prefix + long)))
})

it('lowers from the CST alone, decoding values and eliminating parentheses and word-form operators', () => {
  const text = '# start\n@cmd 1.25s #F9A "a\\n{{x}}" value=$(not (true and false) or true)'
  const root = parse(text).root
  const result = lower({ path: 'test.hoshi', root })
  expect(result.diagnostics).toEqual([])
  const command = result.ast.labels[0]?.body[0]
  expect(command?.syntax.parent?.kind).toBe('GlobalSection')
  expect(command?.args[0]?.value).toMatchObject({ kind: 'duration', value: 1250 })
  expect(command?.args[1]?.value).toMatchObject({ kind: 'color', value: '#ff99aa' })
  expect(command?.args[2]?.value).toMatchObject({ kind: 'string', runs: [{ text: 'an{x}' }] })
  expect(command?.args[3]?.value).toMatchObject({
    kind: 'expression',
    expression: {
      kind: 'binary',
      operator: '||',
      left: { kind: 'unary', operator: '!', arg: { kind: 'binary', operator: '&&' } },
    },
  })
})

it('dedents raw blocks by fence column, normalizes line endings and preserves lines with insufficient indentation', () => {
  const env = testEnvironment([{ id: 'chart', version: '1', commands: { chart: { body: 'raw' } } }])
  const text = '# start\r\n@chart\r\n    ``` notes\r\n      a\r\n  \r\n    b\r\n    ```\r\n'
  const program = compiled(text, env)
  expect(firstNode(program).raw).toBe('  a\n\nb')
  const lowered = lower({ path: 'test.hoshi', root: parse(text).root })
  expect(lowered.ast.labels[0]?.body[0]?.raw[0]?.info).toBe('notes')
})

it('keeps if chains across comments and blank lines and ends them at other statements', () => {
  const node = firstNode(
    compiled('# start\n@if true\n    @end\n// comment\n\n@elif false\n    @end\n@else\n    @end'),
  )
  expect(node.branches?.map((branch) => branch.cond)).toEqual([
    { lit: true },
    { lit: false },
    undefined,
  ])
})

it.each(['    - item', '    prop=1', '    ```\n    raw\n    ```'])(
  'ends an if chain at structures extracted from the body for %s',
  (middle) => {
    const source = `# start\n@custom\n    @if true\n${middle}\n    @else`
    const result = lower({ path: 'test.hoshi', root: parse(source).root })
    expect(result.diagnostics.some((d) => d.code === 'HS2002')).toBe(true)
  },
)

it('removes only the escaping backslash without introducing control characters and uses br for line breaks', () => {
  const node = firstNode(compiled('# start\n文本\\n\\r\\t\\x{{}}{br}'))
  expect(node.args.text).toEqual({ text: [{ text: '文本nrtx{}' }, { tag: 'br' }] })
})
