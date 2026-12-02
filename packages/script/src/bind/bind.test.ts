import { expect, it } from 'vitest'
import { compile } from '../compile'
import { lower } from '../lower'
import { parse } from '../parser/parse'
import { debugDump } from '../syntax/print'
import { samplePlugins, testEnvironment } from '../test-environment'
import { compiled, firstNode, fixtures } from '../test-support'
import { bind } from './index'
import { createRegistry, type PluginSchemas } from './registry'

const diagnostics = (text: string): ReturnType<typeof compile>['diagnostics'] =>
  compile({ files: [{ path: 'a.hoshi', text }], env: testEnvironment() }).diagnostics
it('validates inline as a boolean schema field', () => {
  const registry = createRegistry([
    { id: 'p', version: '1', commands: { c: { inline: 'yes' as never } } },
  ])
  expect(registry.problems).toEqual([expect.objectContaining({ code: 'HS2147' })])
})
it.each(['@end', '@wait 1s', '@call start', '@title "Title"', '@flash red 0.1s wait'])(
  'D163 rejects non-presentational inline commands and wait: %s',
  (command) => {
    expect(diagnostics(`# start\nText{${command}}`).some((d) => d.code === 'HS2304')).toBe(true)
  },
)
it.each(['@flash red 0.1s', '@flash red 0.1s nowait', '@shake screen', '@sfx ping'])(
  'D163 accepts explicitly inline schemas without wait: %s',
  (command) => {
    expect(diagnostics(`# start\nText{${command}}`).filter((d) => d.code === 'HS2304')).toEqual([])
  },
)
it('preserves the C4 CST with an empty registry and compiles all samples without exceptions or syntax errors', () => {
  for (const fixture of fixtures) {
    const result = compile({
      files: [{ path: fixture.name, text: fixture.text }],
      env: { registry: createRegistry([]), characters: {} },
    })
    expect(debugDump(result.files[0]?.parse.root ?? parse('').root)).toBe(
      debugDump(parse(fixture.text).root),
    )
    expect(result.program).toBeUndefined()
    expect(result.diagnostics.length).toBeGreaterThan(0)
    expect(result.diagnostics.every((d) => /^HS2[123]/.test(d.code))).toBe(true)
  }
})
it('diagnoses only the name of an unknown instruction and skips its arguments, modifiers and body', () => {
  const result = diagnostics(
    '# start\n@missing.plugin bad=$(unknown) [not_registered]\n    @also_missing a=2',
  )
  expect(result).toHaveLength(1)
  expect(result[0]?.message).toContain('plugin missing is missing')
  expect(result[0]?.range).toEqual({ start: 9, end: 23 })
})
it('lists candidates for ambiguous plugin short names and accepts qualified names and explicit aliases', () => {
  const plugins: PluginSchemas[] = [
    { id: 'a', version: '1', commands: { show: {} } },
    { id: 'b', version: '2', commands: { show: {} } },
  ]
  const ambiguous = compile({
    files: [{ path: 'a', text: '# start\n@show' }],
    env: { registry: createRegistry(plugins), characters: {} },
  })
  expect(ambiguous.diagnostics[0]?.message).toContain('a.show, b.show')
  const program = compiled('# start\n@show\n@b.show', {
    registry: createRegistry(plugins, { show: 'a.show' }),
    characters: {},
  })
  expect(program.labels.start?.body.map((n) => n.op)).toEqual(['a.show', 'b.show'])
  expect(program.plugins).toEqual({ a: '1', b: '2' })
})
it('runs lowering and binding after parse errors and omits program from failed compilation results', () => {
  const result = compile({
    files: [{ path: 'a', text: '# start\n@wait "unterminated\n@unknown\n@else' }],
    env: testEnvironment(),
  })
  expect(result.program).toBeUndefined()
  expect(result.diagnostics.map((d) => d.code)).toEqual(
    expect.arrayContaining(['HS1009', 'HS2002', 'HS2101', 'HS2104']),
  )
})
it('deduplicates diagnostics by file, range and code and limits modifier ranges to their names', () => {
  const result = diagnostics('# start\n@end [mystery]')
  expect(result).toHaveLength(1)
  expect(result[0]?.range).toEqual({ start: 14, end: 21 })
})
it('merges property lines with named arguments and rejects duplicate names, unknown properties and non-bare flags', () => {
  const program = compiled(
    '# start\n@room r\n    @hotspot h\n        area=rect(1,2,3,4)\n        cursor=back',
  )
  expect(firstNode(program).body?.[0]?.args).toEqual({
    name: { lit: 'h' },
    area: { call: 'rect', args: [1, 2, 3, 4].map((lit) => ({ lit })) },
    cursor: { lit: 'back' },
  })
  for (const [source, code] of [
    ['@music a loop=true', 'HS2126'],
    ['@room r\n    @hotspot h area=rect(1,2,3,4)\n        area=rect(1,2,3,4)', 'HS2112'],
    ['@room r\n    bad=1', 'HS2111'],
  ])
    expect(diagnostics(`# start\n${source}`).some((d) => d.code === code)).toBe(true)
})
it('accepts explicitly named positional arguments, prepositions, wait flags and reactive subscriptions', () => {
  const program = compiled(
    '@state\n    x = true\n# start\n@scene background=room with fade(1s) nowait\n@room r\n    @hotspot h\n        sprite=$(x ? "a" : "b")',
  )
  expect(firstNode(program)).toMatchObject({
    wait: false,
    args: {
      background: { ref: 'asset', name: 'room' },
      transition: { call: 'fade', args: [{ lit: 1000 }] },
    },
  })
  expect(program.labels.start?.body[1]?.body?.[0]?.args.sprite).toMatchObject({ reactive: true })
  expect(diagnostics('# start\n@scene a wait nowait').some((d) => d.code === 'HS2128')).toBe(true)
  expect(diagnostics('# start\n@scene a b').some((d) => d.code === 'HS2109')).toBe(true)
})
it('checks mutually exclusive character attributes, character motions, actions and resource existence', () => {
  expect(diagnostics('# start\nhina.smile.blush: text').some((d) => d.code === 'HS2214')).toBe(true)
  const node = firstNode(compiled('# start\nhina.uniform.smile ~fidget: text{~peek}'))
  expect(node.args.motions).toEqual({ list: [{ call: 'fidget', args: [] }] })
  expect(diagnostics('# start\n@show missing').some((d) => d.code === 'HS2207')).toBe(true)
  const result = compile({
    files: [{ path: 'a', text: '# start\n@scene missing' }],
    env: { ...testEnvironment(), assets: () => false },
  })
  expect(result.diagnostics.some((d) => d.code === 'HS2217')).toBe(true)
})
it('preserves prefix whitespace on narrator fallback for a candidate speaker and decodes the remaining content', () => {
  const result = compile({
    files: [{ path: 'a', text: '# start\n时间 as "未知" ~jump：  现在{{x}}' }],
    env: testEnvironment(),
  })
  expect(result.diagnostics.map((d) => d.severity)).toEqual(['info'])
  expect(result.program && firstNode(result.program).args.text).toEqual({
    text: [{ text: '时间 as "未知" ~jump：  现在{x}' }],
  })
})
it("binds event wildcards and arguments against the immediate owner's event schema", () => {
  const node = firstNode(
    compiled('# start\n@room r\n    @hotspot h\n        @on use * [once]\n            @end'),
  )
  expect(node.body?.[0]?.handlers?.[0]).toMatchObject({
    event: 'use',
    args: [{ wildcard: true }],
    mods: [{ name: 'once' }],
    body: [{ op: 'core.end' }],
  })
  expect(
    diagnostics('# start\n@room r\n    @if true\n        @on enter').some(
      (d) => d.code === 'HS2123',
    ),
  ).toBe(true)
  expect(diagnostics('# start\n@choice\n    @on timeout x').some((d) => d.code === 'HS2122')).toBe(
    true,
  )
})
it('omits id and sig from inline instructions and tracks plugin use by tags, actions and functions', () => {
  const program = compiled('# start\n$ give("x")\nhina: {glitch}x{/glitch}{~jump}{@flash red 0.1s}')
  expect(program.plugins).toEqual({
    effects: '1.0.0',
    inventory: '1.0.0',
    stage: '1.0.0',
    vn: '1.0.0',
  })
  const value = program.labels.start?.body[1]?.args.text
  expect(value && 'text' in value ? value.text.at(-1) : undefined).toEqual({
    command: { op: 'stage.flash', args: { color: { lit: 'red' }, duration: { lit: 100 } } },
  })
})
it('retains the migration subject during binding and assigns public IR identities during compile', () => {
  const result = bind([lower({ path: 'a', root: parse('# start\n@end').root }).ast], {
    registry: createRegistry([]),
    characters: {},
  })
  expect(result.diagnostics).toEqual([])
  const node = firstNode(result.program)
  expect(node.op).toBe('core.end')
  expect(node.id).toBe('')
  expect(result.subjects).toMatchObject([{ kind: 'node', target: node }])
  expect(firstNode(compiled('# start\n@end')).id).not.toBe('')
})
it('checks function arity, member calls and constant defaults', () => {
  for (const [statement, code] of [
    ['$ random(1)', 'HS2212'],
    ['$ missing()', 'HS2204'],
    ['$ a.b()', 'HS2211'],
  ])
    expect(diagnostics(`# start\n${statement}`).some((d) => d.code === code)).toBe(true)
  const program = compiled(
    '@state\n    a = [1, -2, {x: true, y: null}]\n@persistent\n    b = "ok"\n@data c from "c.yaml"\n# start\n$ a[0] = len(a)',
  )
  expect(program.state).toEqual({ a: [1, -2, { x: true, y: null }] })
  expect(program.persistent).toEqual({ b: 'ok' })
  expect(program.data).toEqual({ c: 'c.yaml' })
})
it('omits unused plugins from the IR', () => {
  expect(firstNode(compiled('# start\n@end')).op).toBe('core.end')
  expect(compiled('# start\n@end').plugins).toEqual({})
  expect(samplePlugins.length).toBeGreaterThan(0)
})

it('applies the enclosing loop or plugin block context to inline control flow', () => {
  expect(
    diagnostics(
      '# start\n@for x in ([1])\n    text{@continue}\n@debate topic\n    text{@resolve done}',
    ).filter((d) => d.code === 'HS2304'),
  ).toHaveLength(2)
  expect(diagnostics('# start\ntext{@continue}').some((d) => d.code === 'HS2124')).toBe(true)
  expect(diagnostics('# start\ntext{@resolve done}').some((d) => d.code === 'HS2125')).toBe(true)
  const env = testEnvironment([
    { id: 'test', version: '1', commands: { inline: { inline: true, parent: ['vn.say'] } } },
  ])
  compiled('# start\ntext{@inline}', env)
})
it('checks attribute conflicts across character paths and attrs arguments and excludes prototype properties from parameters', () => {
  expect(
    diagnostics('# start\n@say "x" speaker=hina.smile attrs=[blush]').some(
      (d) => d.code === 'HS2214',
    ),
  ).toBe(true)
  expect(diagnostics('# start\n@end constructor=1').some((d) => d.code === 'HS2103')).toBe(true)
})
it('declares globals through named data arguments, rejects dynamic filenames and accepts nested negation in constants', () => {
  const program = compiled(
    '@data name=visitors file="visitors.yaml"\n@state\n    x = -(-2)\n# start\n@title "{$visitors}"',
  )
  expect(program.data).toEqual({ visitors: 'visitors.yaml' })
  expect(program.state).toEqual({ x: 2 })
  expect(
    diagnostics('@data visitors from $("visitors.yaml")').some((d) => d.code === 'HS2131'),
  ).toBe(true)
})

it.each(['none', 'raw', 'script', 'clauses'] as const)(
  'accepts property arguments for block body type %s',
  (body) => {
    const env = testEnvironment([
      {
        id: 'test',
        version: '1',
        commands: {
          props: { body, args: { value: { type: 'number', prop: true, required: true } } },
        },
      },
    ])
    const raw = body === 'raw' ? '\n    ```\n    raw\n    ```' : ''
    const property = firstNode(compiled(`# start\n@props\n    value=2${raw}`, env))
    const inline = firstNode(compiled(`# start\n@props value=2${raw}`, env))
    expect(property.args).toEqual({ value: { lit: 2 } })
    expect(property.sig).toBe(inline.sig)
    if (body === 'raw') expect(property.raw).toBe('raw')
    const duplicate = compile({
      files: [{ path: 'a', text: `# start\n@props value=1\n    value=2${raw}` }],
      env,
    })
    expect(duplicate.diagnostics.map((d) => d.code)).toEqual(['HS2112'])
  },
)
it('supports named calls through core label parameters and preserves generic label type restrictions', () => {
  const node = firstNode(compiled('# start\n@call target=other(1)\n# other(p)'))
  expect(node.args).toEqual({
    args: { list: [{ lit: 1 }] },
    target: { ref: 'label', name: 'other' },
  })
  const env = testEnvironment([
    {
      id: 'test',
      version: '1',
      commands: { reference: { args: { target: { type: 'label', positional: 0 } } } },
    },
  ])
  const result = compile({ files: [{ path: 'a', text: '# start\n@reference start()' }], env })
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS2104'])
})
