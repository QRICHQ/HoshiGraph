import { expect, it } from 'vitest'
import { bind } from '../bind'
import { compile } from '../compile'
import { CompileDiagnostics } from '../diagnostics'
import { lower } from '../lower'
import { parse } from '../parser/parse'
import { testEnvironment } from '../test-environment'
import { fixtures } from '../test-support'
import { analyzeFlow } from './index'

const env = testEnvironment()
function analyze(
  text: string,
  entry?: string,
): {
  outside: string[]
  inside: string[]
  errors: string[]
} {
  const parsed = parse(text)
  expect(parsed.diagnostics).toEqual([])
  const ast = lower({ path: 'test.hoshi', root: parsed.root })
  expect(ast.diagnostics).toEqual([])
  const bound = bind([ast.ast], env)
  expect(bound.diagnostics).toEqual([])
  const diagnostics = new CompileDiagnostics()
  const facts = analyzeFlow(bound.program, env.registry, entry, diagnostics)
  return {
    outside: [...facts.outsideCall].sort(),
    inside: [...facts.inCall].sort(),
    errors: diagnostics.items.map((d) => d.message.match(/label (\S+)/)?.[1] ?? ''),
  }
}

it.each([
  ['an ordinary command that continues by default', '@show hina', true],
  ['an end that never continues', '@end', false],
  ['an if without else', '@if true\n    -> done', true],
  [
    'an if/elif/else where every branch jumps',
    '@if true\n    -> done\n@elif false\n    -> done\n@else\n    -> done',
    false,
  ],
  ['an if with a branch that continues', '@if true\n    -> done\n@else\n    @wait', true],
  ['a match without a wildcard', '@match 1\n    - 1\n        -> done', true],
  ['a match with a conditional wildcard', '@match 1\n    - * [if true]\n        -> done', true],
  ['a match with an unconditional wildcard', '@match 1\n    - *\n        -> done', false],
  [
    'a choice where every option jumps',
    '@choice\n    - A\n        -> done\n    - B\n        -> done',
    false,
  ],
  ['a choice with only conditional items', '@choice\n    - A [if true]\n        -> done', true],
  [
    'a choice whose timeout handler continues',
    '@choice\n    - A\n        -> done\n    @on timeout\n        @wait',
    true,
  ],
  ['a choice with only a handler', '@choice\n    @on timeout\n        -> done', true],
  ['an empty list item that continues', '@choice\n    - A', true],
  ['a room without resolve', '@room r', false],
  ['a room with resolve in its handler', '@room r\n    @on enter\n        @resolve', true],
  ['an unreachable resolve', '@room r\n    @on enter\n        -> done\n        @resolve', true],
  ['a resolve across a core ancestor', '@room r\n    @if true\n        @resolve', true],
  ['a resolve owned by a nested plugin', '@room r\n    @nvl\n        @resolve', false],
  ['a jump at the end of parallel', '@parallel\n    -> done', false],
  ['a jump at the end of nvl', '@nvl\n    -> done', false],
  ['an empty body that continues', '@nvl', true],
  ['a plugin block without declared flow', '@debate "x"\n    -> done', true],
  ['a for loop that continues by default', '@for x in ([1])\n    @break', true],
  ['statements following end', '@end\n@wait', false],
] as const)('analyzes control flow for %s', (_name, body, completes) => {
  const result = analyze(`# start\n${body}\n# done\n@end`, 'start')
  expect(result.errors).toEqual(completes ? ['start'] : [])
})

it('marks only reset targets and their jump closure as NC without an entry and leaves an ordinary start label unmarked', () => {
  expect(analyze('# start\n@wait')).toEqual({ outside: [], inside: [], errors: [] })
  expect(analyze('# start\n-> target [reset]\n# target\n-> final\n# final\n@wait')).toEqual({
    outside: ['final', 'target'],
    inside: [],
    errors: ['final'],
  })
})
it('follows static jumps from an explicit entry and handles a missing entry', () => {
  const text = '# start\n-> other\n# other\n-> last\n# last'
  expect(analyze(text, 'start').outside).toEqual(['last', 'other', 'start'])
  expect(analyze(text, 'other').outside).toEqual(['last', 'other'])
  expect(analyze(text, 'missing')).toEqual({ outside: [], inside: [], errors: [] })
})
it('allows fallthrough in call-only labels and reports it for labels reached by both a jump and a call', () => {
  const text = '# start\n@call helper\n@end\n# helper\n@wait'
  expect(analyze(text, 'start')).toEqual({ outside: ['start'], inside: ['helper'], errors: [] })
  expect(analyze(text.replace('@end', '-> helper'), 'start')).toEqual({
    outside: ['helper', 'start'],
    inside: ['helper'],
    errors: ['helper'],
  })
})
it('roots MC at the title, stops its jump closure at reset and omits edges for dynamic call and jump', () => {
  const text =
    '# start\n@call $("dynamic")\n-> $("dynamic")\n# _title\n-> helper\n# helper\n-> outside [reset]\n# outside\n@end'
  expect(analyze(text)).toEqual({
    outside: ['outside'],
    inside: ['_title', 'helper'],
    errors: ['', ''],
  })
})
it('tracks label edges for jumps in blocks, branches, items and handlers including unreachable code', () => {
  const text =
    '# start\n@nvl\n    -> a\n@if true\n    -> b\n@choice\n    - A\n        -> c\n    @on timeout\n        -> d\n# a\n@end\n# b\n@end\n# c\n@end\n# d\n@end'
  expect(analyze(text, 'start').outside).toEqual(['a', 'b', 'c', 'd', 'start'])
})
it('locates HS2401 at the last top-level statement header or empty label header and maps the file index', () => {
  const result = compile({
    env,
    entry: 'start',
    files: [
      { path: 'z.hoshi', text: '# start\n@call empty\n@nvl\n    @wait\n' },
      { path: 'a.hoshi', text: '# empty\n-> empty [reset]' },
    ],
  })
  expect(result.diagnostics).toEqual([
    expect.objectContaining({ code: 'HS2401', file: 'z.hoshi', range: { start: 20, end: 24 } }),
  ])
  const empty = compile({ env, entry: 'start', files: [{ path: 'x', text: '# start' }] })
  expect(empty.diagnostics[0]).toMatchObject({ code: 'HS2401', range: { start: 0, end: 7 } })
  expect(empty.program).toBeUndefined()
  expect(empty.locks).toEqual([])
})
it('skips flow analysis on prior errors or registry problems and still runs source lint', () => {
  const result = compile({
    env,
    entry: 'start',
    files: [{ path: 'x', text: '# start\n@absent\nshow hina at left' }],
  })
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS2101', 'HS4101'])
  const badEnv = testEnvironment([{ id: 'core', version: '1' }])
  const bad = compile({
    env: badEnv,
    entry: 'start',
    files: [{ path: 'x', text: '# start\nshow hina at left' }],
  })
  expect(bad.diagnostics.map((d) => d.code)).toEqual(['HS4101'])
})
it('compiles all four full sample projects without flow or lint diagnostics with either no entry or an explicit start', () => {
  for (const prefix of ['01-', '02-', '03-', '04-']) {
    const files = fixtures
      .filter((f) => f.name.startsWith(prefix))
      .map((f) => ({ path: f.name, text: f.text }))
    for (const entry of [undefined, 'start']) {
      const result = compile({ files, env, ...(entry ? { entry } : {}) })
      expect(
        result.diagnostics.filter(
          (d) => d.code === 'HS2401' || d.code.startsWith('HS41') || d.severity === 'error',
        ),
        prefix,
      ).toEqual([])
      expect(result.program).toBeDefined()
    }
  }
})
