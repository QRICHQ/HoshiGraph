import { expect, it } from 'vitest'
import { parse } from '../parser/parse'
import { testEnvironment } from '../test-environment'
import { compiled, firstNode, semanticIR } from '../test-support'
import { lower } from './index'

it.each([
  ['雨落了下来。', '@say "雨落了下来。"'],
  ['hina.smile ~jump: 台词', '@say "台词" speaker=hina attrs=[smile] motions=[jump]'],
  ['hina as "？？？": 台词', '@say "台词" speaker=hina name="？？？"'],
  ['$ a += 1', '@set a += 1'],
  ['$ give("灯泡")', '@set give("灯泡")'],
  ['-> start [reset]', '@jump start [reset]'],
  [
    'hina:\n    一\n    .blush ~fidget 二\n    三',
    '@say "一" speaker=hina\n@say "二" speaker=hina attrs=[blush] motions=[fidget]\n@say "三" speaker=hina',
  ],
  ['\\@转义', '@say "@转义"'],
  ['"路人": 台词', '@say "台词" name="路人"'],
  [
    'hina.smile as "？？？" ~jump:\n    一\n    .blush ~fidget 二',
    '@say "一" speaker=hina attrs=[smile] motions=[jump] name="？？？"\n@say "二" speaker=hina attrs=[blush] motions=[fidget] name="？？？"',
  ],
])('语法糖与长写法的 IR 相同：%s', (sugar, long) => {
  const prefix = '@state\n    a = 0\n# start\n'
  expect(semanticIR(compiled(prefix + sugar))).toEqual(semanticIR(compiled(prefix + long)))
})

it('lower 只使用 CST，解码值并消除括号和词形运算符', () => {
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

it('原始块按围栏列去缩进、归一换行且保留不足列数的行', () => {
  const env = testEnvironment([{ id: 'chart', version: '1', commands: { chart: { body: 'raw' } } }])
  const text = '# start\r\n@chart\r\n    ``` notes\r\n      a\r\n  \r\n    b\r\n    ```\r\n'
  const program = compiled(text, env)
  expect(firstNode(program).raw).toBe('  a\n\nb')
  const lowered = lower({ path: 'test.hoshi', root: parse(text).root })
  expect(lowered.ast.labels[0]?.body[0]?.raw[0]?.info).toBe('notes')
})

it('注释和空行不打断 if 链，其他语句会打断', () => {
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
  '从 body 提取的结构同样打断 if 链：%s',
  (middle) => {
    const source = `# start\n@custom\n    @if true\n${middle}\n    @else`
    const result = lower({ path: 'test.hoshi', root: parse(source).root })
    expect(result.diagnostics.some((d) => d.code === 'HS2002')).toBe(true)
  },
)

it('反斜杠只去掉自身，不引入控制字符；换行仍用 br', () => {
  const node = firstNode(compiled('# start\n文本\\n\\r\\t\\x{{}}{br}'))
  expect(node.args.text).toEqual({ text: [{ text: '文本nrtx{}' }, { tag: 'br' }] })
})
