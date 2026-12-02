import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { compiled, firstNode } from '../test-support'
import type { ArgSchema } from './registry'

function environment(arg: ArgSchema): ReturnType<typeof testEnvironment> {
  return testEnvironment([
    {
      id: 'test',
      version: '1',
      commands: { value: { args: { value: { ...arg, positional: 0, required: true } } } },
    },
  ])
}
it.each<[ArgSchema, string, unknown]>([
  [{ type: 'text' }, 'bare/path', { text: [{ text: 'bare/path' }] }],
  [
    { type: 'text' },
    '"a{b}b{/b}"',
    { text: [{ text: 'a' }, { tag: 'b' }, { text: 'b' }, { close: 'b' }] },
  ],
  [{ type: 'string' }, '"a\\tb"', { lit: 'atb' }],
  [{ type: 'number' }, '-1.25', { lit: -1.25 }],
  [{ type: 'duration' }, '0.0015s', { lit: 2 }],
  [{ type: 'color' }, '#AbC', { lit: '#aabbcc' }],
  [{ type: 'bool' }, 'false', { lit: false }],
  [{ type: 'enum', values: ['a', 'b'] }, 'a', { lit: 'a' }],
  [{ type: 'asset', kind: 'image' }, 'background/room', { ref: 'asset', name: 'background/room' }],
  [{ type: 'play' }, 'inspect', { ref: 'play', name: 'inspect' }],
  [{ type: 'screen' }, 'phone', { ref: 'screen', name: 'phone' }],
  [
    { type: 'character' },
    'hina.uniform.smile',
    { ref: 'character', name: 'hina', attrs: ['uniform', 'smile'] },
  ],
  [{ type: 'attrs' }, '[uniform,smile]', { list: [{ lit: 'uniform' }, { lit: 'smile' }] }],
  [{ type: 'motion' }, 'jump', { call: 'jump', args: [] }],
  [{ type: 'motion' }, 'shake(strong)', { call: 'shake', args: [{ lit: 'strong' }] }],
  [{ type: 'transition' }, 'fade', { call: 'fade', args: [] }],
  [{ type: 'transition' }, 'fade(0.1s)', { call: 'fade', args: [{ lit: 100 }] }],
  [
    { type: 'shape' },
    'rect(1,2,3,4)',
    { call: 'rect', args: [1, 2, 3, 4].map((lit) => ({ lit })) },
  ],
  [
    { type: 'shape' },
    'polygon(1,2,3,4,5,6)',
    { call: 'polygon', args: [1, 2, 3, 4, 5, 6].map((lit) => ({ lit })) },
  ],
  [{ type: 'shape' }, 'edge(top)', { call: 'edge', args: [{ lit: 'top' }] }],
  [{ type: 'item' }, '"key"', { lit: 'key' }],
  [{ type: 'item', wildcard: true }, '*', { wildcard: true }],
  [{ type: 'expr' }, '$(1 + 2)', { expr: { binary: '+', left: { lit: 1 }, right: { lit: 2 } } }],
  [
    { type: 'list', of: { type: 'duration' } },
    '[1s,500ms]',
    { list: [{ lit: 1000 }, { lit: 500 }] },
  ],
  [
    { type: 'any' },
    '[true,false,null,#ABC,1s,f(x)]',
    {
      list: [
        { lit: true },
        { lit: false },
        { lit: null },
        { lit: '#aabbcc' },
        { lit: 1000 },
        { call: 'f', args: [{ lit: 'x' }] },
      ],
    },
  ],
])('applies schema %j to coerce the argument %s', (schema, value, expected) => {
  // Named lists avoid the CST's reserved trailing modifier syntax.
  const source = `# start\n@value value=${value}`
  expect(firstNode(compiled(source, environment(schema))).args.value).toEqual(expected)
})
it.each<[ArgSchema, string]>([
  [{ type: 'string' }, '"{b}tag{/b}"'],
  [{ type: 'string' }, '"{$1}"'],
  [{ type: 'number' }, '1s'],

  [{ type: 'bool' }, '"true"'],
  [{ type: 'enum', values: ['a'] }, 'b'],
  [{ type: 'asset' }, '"file"'],
  [{ type: 'asset' }, '#abc'],
  [{ type: 'asset', kind: 'mask' }, '#abc'],
  [{ type: 'play' }, '#abc'],
  [{ type: 'screen' }, '#abc'],
  [{ type: 'shape' }, 'rect(1,2,3)'],
  [{ type: 'shape' }, 'polygon(1,2,3,4)'],
  [{ type: 'shape' }, 'polygon(1,2,3,4,5,6,7)'],
  [{ type: 'shape' }, 'edge(center)'],
  [{ type: 'item' }, '*'],
  [{ type: 'list', of: { type: 'number' } }, '[a]'],
  [{ type: 'expr' }, 'true'],
  [{ type: 'any' }, '"{b}tag{/b}"'],
])('rejects invalid arguments for schema %j and input %s', (schema, value) => {
  const result = compile({
    files: [{ path: 'a', text: `# start\n@value value=${value}` }],
    env: environment(schema),
  })
  expect(result.diagnostics.some((d) => d.code === 'HS2104')).toBe(true)
})
it('accepts expressions for all argument types and adds a subscription marker only for reactive schemas', () => {
  const types: ArgSchema['type'][] = [
    'text',
    'string',
    'number',
    'duration',
    'bool',
    'color',
    'enum',
    'asset',
    'character',
    'attrs',
    'motion',
    'label',
    'shape',
    'item',
    'expr',
    'list',
    'transition',
    'play',
    'screen',
    'any',
  ]
  for (const type of types)
    for (const reactive of [false, true]) {
      const value = firstNode(compiled('# start\n@value $(1)', environment({ type, reactive })))
        .args.value
      expect(value).toEqual({ expr: { lit: 1 }, ...(reactive ? { reactive: true } : {}) })
    }
})
it.each([
  ['#1D2433', '#1d2433'],
  ['#abc', '#aabbcc'],
])('@scene binds %s as a solid background without an asset lookup', (color, name) => {
  const env = { ...testEnvironment(), assets: () => false }
  const node = firstNode(compiled(`# start\n@scene ${color} with fade(1s)`, env))
  expect(node.args.background).toEqual({ ref: 'asset', name })
})
it('@scene rejects a quoted color', () => {
  const result = compile({
    files: [{ path: 'a', text: '# start\n@scene "#1d2433"' }],
    env: testEnvironment(),
  })
  expect(result.diagnostics.map((d) => d.code)).toContain('HS2104')
})
it('normalizes bare transition names and zero-argument transition calls identically', () => {
  expect(firstNode(compiled('# start\n@scene a with fade')).args).toEqual(
    firstNode(compiled('# start\n@scene a with fade()')).args,
  )
})
it('accepts match literals and a final wildcard and rejects calls, dynamic values and early wildcards', () => {
  const program = compiled('# start\n@match 1\n    - "a"\n    - 2\n    - true\n    - *')
  expect(firstNode(program).items?.map((i) => i.label)).toEqual([
    { lit: 'a' },
    { lit: 2 },
    { lit: true },
    { wildcard: true },
  ])
  for (const [items, code] of [
    ['    - *\n    - 2', 'HS2133'],
    ['    - fade(1s)', 'HS2104'],
    ['    - $(1)', 'HS2104'],
  ]) {
    const result = compile({
      files: [{ path: 'a', text: `# start\n@match 1\n${items}` }],
      env: testEnvironment(),
    })
    expect(result.diagnostics.some((d) => d.code === code)).toBe(true)
  }
})
it('records plugin versions for extension modifiers, tags, functions, actions and transitions', () => {
  const env = testEnvironment([
    {
      id: 'custom',
      version: '^2',
      commands: {
        custom: {
          args: { move: { type: 'motion' }, transition: { type: 'transition' } },
          modifiers: ['unless'],
        },
      },
      modifiers: { unless: { arg: 'expr' } },
      tags: { custom: { paired: false, arg: { type: 'number' } } },
      motions: ['customMove'],
      transitions: ['customFade'],
      functions: { customFn: { minArgs: 0, maxArgs: 0 } },
    },
  ])
  const program = compiled(
    '# start\n@custom move=customMove transition=customFade [unless customFn()]\ntext{custom=2}',
    env,
  )
  expect(program.plugins).toEqual({ custom: '^2', vn: '1.0.0' })
})
it.each([
  ['{br}{/br}', 'HS2305'],
  ['{b}{i}x{/b}{/i}', 'HS2305'],
  ['{ruby}x{/ruby}', 'HS2306'],
  ['{b=1}x{/b}', 'HS2306'],
  ['{unknown}', 'HS2301'],
  ['{b}x', 'HS2305'],
])('matches text tags in stack order and validates their arguments for %s', (text, code) => {
  const result = compile({
    files: [{ path: 'a', text: `# start\n${text}` }],
    env: testEnvironment(),
  })
  expect(result.diagnostics.some((d) => d.code === code)).toBe(true)
})
it('requires exactly one fence for raw blocks, rejects dialogue in clauses and permits comment-only none bodies', () => {
  const env = testEnvironment([{ id: 'raw', version: '1', commands: { raw: { body: 'raw' } } }])
  for (const source of [
    '@raw',
    '@raw\n    text',
    '@raw\n    ```\n    a\n    ```\n    ```\n    b\n    ```',
    '@choice\n    text',
  ]) {
    const result = compile({ files: [{ path: 'a', text: `# start\n${source}` }], env })
    expect(
      result.diagnostics.some((d) => d.code === (source.startsWith('@raw') ? 'HS2118' : 'HS2121')),
    ).toBe(true)
  }
  compiled('# start\n@end\n    // only a comment\n')
})

it.each(['0.5', '0.5s', '500ms'])(
  'normalizes seconds and unit-suffixed durations to integer milliseconds for %s',
  (value) => {
    expect(firstNode(compiled(`# start\n@wait ${value}`)).args.duration).toEqual({ lit: 500 })
    expect(firstNode(compiled(`# start\ntext{w=${value}}`)).args.text).toEqual({
      text: [{ text: 'text' }, { tag: 'w', arg: { lit: 500 } }],
    })
  },
)
it('rounds duration once for floating-point error and rejects seconds conversion overflow before emitting IR', () => {
  expect(firstNode(compiled('# start\n@wait 0.0015')).args.duration).toEqual({ lit: 2 })
  for (const suffix of ['', 's']) {
    const result = compile({
      files: [{ path: 'a', text: `# start\n@wait ${'9'.repeat(308)}${suffix}` }],
      env: testEnvironment(),
    })
    expect(result.diagnostics.map((d) => d.code)).toContain('HS2005')
    expect(result.program).toBeUndefined()
  }
})
