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
  ['an assignment value', '$ x = give("x")'],
  ['an if condition', '@if give("x")\n    @end'],
  ['a nested write call', '$ give(take("x"))'],
  ['an array argument', '$ len([give("x")])'],
  ['an object field', '$ x = {a: give("x")}'],
  ['a ternary branch', '$ x = false ? give("x") : 0'],
  ['an assignment subscript', '$ x[give("x")] = 1'],
  ['an if modifier', '@end [if give("x")]'],
  ['text interpolation', '文字 {$give("x")}'],
  ['a command argument', '@once $(give("x"))'],
])(
  'reports the position-specific diagnostic for a write function outside a call statement root in %s',
  (_name, body) => {
    const result = check(body)
    expect(
      result.diagnostics.filter((d) => d.code === (body.startsWith('文字') ? 'HS2220' : 'HS2218')),
    ).toHaveLength(1)
    expect(result.program).toBeUndefined()
  },
)
it.each([
  '@reactive $(random())',
  '@reactive $(randint(1, 6))',
  '@reactive $(pick([1]))',
  '@reactive $(draw())',
  '@reactive $(give("x"))',
  '@reactive $(len([random()]))',
  '@reactive $(false ? random() : 1)',
  '@reactive $({x: take("x")})',
])('reports HS2219 for random or write calls in reactive arguments for %s', (body) => {
  const result = check(body)
  expect(result.diagnostics.filter((d) => d.code === 'HS2219')).toHaveLength(1)
  expect(result.program).toBeUndefined()
})
it.each([
  ['a root give call', '$ give("铜钥匙")'],
  ['a root take call', '$ take("x")'],
  ['a random write argument', '$ give(randint(1, 6))'],
  ['a random assignment', '$ x = random()'],
  ['a random condition', '@if random() > 0\n    @end'],
  ['a random nonreactive argument', '@once $(draw())'],
  ['an implicit read in a reactive argument', '@reactive $(readValue())'],
  ['an explicit read in a reactive argument', '@reactive $(readExplicit())'],
  ['a built-in read in a reactive argument', '@reactive $(len([1]))'],
  ['a standalone read call', '$ readValue()'],
])('compiles valid function effect positions for %s', (_name, body) => {
  const result = check(body)
  expect(result.diagnostics).toEqual([])
  expect(result.problems).toEqual([])
  expect(result.program).toBeDefined()
})
it.each(['invalid', '', null, 1, false, {}, []])(
  'blocks compilation with registry diagnostic HS2145 for invalid effect %j',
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
it('validates only effect and accepts an omitted effect or any of the three valid effects', () => {
  for (const effect of [undefined, 'read', 'random', 'write'] as const) {
    expect(
      createRegistry([
        { id: 'p', version: '1', functions: { f: { minArgs: -1, maxArgs: -2, effect } } },
      ]).problems,
    ).toEqual([])
  }
})

it.each([
  ['interpolation', '文字 {$CALL}'],
  ['a wait tag', '文字 {w=$(CALL)}'],
  ['an inline motion', '文字 {~nod($(CALL))}'],
  ['an inline command', '文字 {@flash $(CALL) 0.1s}'],
  ['choice text', '@choice\n    - 选择 {$CALL}\n        @end'],
  ['a say argument', '@say $(CALL)'],
])('allows only read effects in all text positions for %s', (_name, template) => {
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

it("reports HS2148 and skips a plugin len that shadows a built-in while allowing names outside the built-ins' own keys", () => {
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
