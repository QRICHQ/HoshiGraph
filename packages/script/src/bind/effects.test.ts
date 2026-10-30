import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { createRegistry, type FunctionSchema } from './registry'

const env = testEnvironment([
  {
    id: 'effectTests',
    version: '1',
    commands: {
      reactive: { args: { value: { type: 'any', positional: 0, reactive: true } } },
      once: { args: { value: { type: 'any', positional: 0 } } },
    },
    functions: {
      readValue: { minArgs: 0 },
      readExplicit: { minArgs: 0, effect: 'read' },
      draw: { minArgs: 0, effect: 'random' },
    },
  },
])
function check(body: string): ReturnType<typeof compile> {
  return compile({
    files: [{ path: 'test.hoshi', text: `@state\n    x = 0\n# start\n${body}\n@end` }],
    env,
  })
}
it.each([
  '$ x = give("x")',
  '@if give("x")\n    @end',
  '$ give(take("x"))',
  '$ len([give("x")])',
  '$ x = {a: give("x")}',
  '$ x = false ? give("x") : 0',
  '$ x[give("x")] = 1',
  '@end [if give("x")]',
  '文字 {$give("x")}',
  '@once $(give("x"))',
])('写函数在非调用语句根位置报告对应的位置诊断：%s', (body) => {
  const result = check(body)
  expect(
    result.diagnostics.filter((d) => d.code === (body.startsWith('文字') ? 'HS2220' : 'HS2218')),
  ).toHaveLength(1)
  expect(result.program).toBeUndefined()
})
it.each([
  '@reactive $(random())',
  '@reactive $(randint(1, 6))',
  '@reactive $(pick([1]))',
  '@reactive $(draw())',
  '@reactive $(give("x"))',
  '@reactive $(len([random()]))',
  '@reactive $(false ? random() : 1)',
  '@reactive $({x: take("x")})',
])('响应式参数中的随机或写调用报 HS2219：%s', (body) => {
  const result = check(body)
  expect(result.diagnostics.filter((d) => d.code === 'HS2219')).toHaveLength(1)
  expect(result.program).toBeUndefined()
})
it.each([
  '$ give("铜钥匙")',
  '$ take("x")',
  '$ give(randint(1, 6))',
  '$ x = random()',
  '@if random() > 0\n    @end',
  '@once $(draw())',
  '@reactive $(readValue())',
  '@reactive $(readExplicit())',
  '@reactive $(len([1]))',
  '$ readValue()',
])('合法函数效果位置仍可编译：%s', (body) => {
  const result = check(body)
  expect(result.diagnostics).toEqual([])
  expect(result.problems).toEqual([])
  expect(result.program).toBeDefined()
})
it.each(['invalid', '', null, 1, false, {}, []])(
  '非法 effect %j 通过注册表 HS2145 阻止编译',
  (effect) => {
    const registry = createRegistry([
      { id: 'bad', version: '1', functions: { f: { minArgs: 0, effect } as FunctionSchema } },
    ])
    expect(registry.problems).toEqual([
      {
        code: 'HS2145',
        plugin: 'bad',
        message: 'Function bad.f effect must be read, random, or write',
      },
    ])
    const result = compile({
      files: [{ path: 'test.hoshi', text: '# start\n@end' }],
      env: { registry, characters: {} },
    })
    expect(result.program).toBeUndefined()
    expect(result.problems).toEqual(registry.problems)
  },
)
it('只验证 effect，省略与三个合法效果均不产生注册表问题', () => {
  for (const effect of [undefined, 'read', 'random', 'write'] as const) {
    expect(
      createRegistry([
        { id: 'p', version: '1', functions: { f: { minArgs: -1, maxArgs: -2, effect } } },
      ]).problems,
    ).toEqual([])
  }
})

it.each([
  '文字 {$CALL}',
  '文字 {w=$(CALL)}',
  '文字 {~nod($(CALL))}',
  '文字 {@flash $(CALL) 0.1s}',
  '@choice\n    - 选择 {$CALL}\n        @end',
  '@say $(CALL)',
])('所有文本位置只允许 read：%s', (template) => {
  for (const call of ['random()', 'randint(1, 2)', 'give("x")']) {
    const result = check(template.replace('CALL', call))
    expect(result.diagnostics.filter((d) => d.code === 'HS2220')).toHaveLength(1)
    expect(result.diagnostics.filter((d) => d.code === 'HS2218' || d.code === 'HS2219')).toEqual([])
    expect(result.program).toBeUndefined()
  }
  const valid = check(template.replace('CALL', 'len([1])'))
  expect(valid.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  expect(valid.program).toBeDefined()
})

it('插件 len 遮蔽内置函数报告 HS2148 并跳过注册，自有键之外的名字不受影响', () => {
  const registry = createRegistry([
    {
      id: 'p',
      version: '1',
      functions: {
        len: { minArgs: 0 },
        toString: { minArgs: 0 },
      },
    },
  ])
  expect(registry.problems).toEqual([
    { code: 'HS2148', plugin: 'p', message: 'Plugin function p.len shadows built-in function len' },
  ])
  expect(registry.functions.has('len')).toBe(false)
  expect(registry.functions.has('toString')).toBe(true)
  const result = compile({
    files: [{ path: 'test.hoshi', text: '# start\n@end' }],
    env: { registry, characters: {} },
  })
  expect(result.program).toBeUndefined()
  expect(result.problems).toEqual(registry.problems)
})
