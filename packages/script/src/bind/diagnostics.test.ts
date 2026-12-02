import { expect, it } from 'vitest'
import { compile } from '../compile'
import { DiagnosticCode, DiagnosticMessages } from '../diagnostics'
import { testEnvironment } from '../test-environment'
import {
  type ArgSchema,
  type BindEnvironment,
  createRegistry,
  type PluginSchemas,
} from './registry'

const sourceCases: [string, string, BindEnvironment?][] = [
  ['HS2001', '@end'],
  ['HS2002', '# start\n@else'],
  ['HS2003', '@state\n    x = "{b}x{/b}"'],
  ['HS2004', '# start\nhina:'],
  ['HS2005', `# start\n@wait ${'9'.repeat(400)}s`],
  ['HS2006', '# start\n@state\n    x = 1'],
  ['HS2007', '# start\n- orphan'],
  ['HS2101', '# start\n@absent'],
  ['HS2102', '# start\n@missing.command'],
  ['HS2103', '# start\n@end bad=1'],
  ['HS2104', '# start\n@wait red'],
  ['HS2105', '# start\n@end [mystery]'],
  ['HS2106', '# start\n@end\n    @end'],
  ['HS2107', '# start\n@hotspot h'],
  ['HS2108', '# start\n@choice\n    @on click'],
  ['HS2109', '# start\n@end a b'],
  [
    'HS2110',
    '# start\n@show',
    testEnvironment([{ id: 'collision', version: '1', commands: { show: {} } }]),
  ],
  ['HS2111', '# start\n@room r\n    absent=1'],
  ['HS2112', '# start\n@end a ending=b'],
  ['HS2113', '# start\n@say'],
  ['HS2115', '# start\n@end [reset]'],
  ['HS2116', '# start\n-> start [reset] [reset]'],
  ['HS2117', '# start\n-> start [reset true]'],
  [
    'HS2118',
    '# start\n@raw',
    testEnvironment([{ id: 'test', version: '1', commands: { raw: { body: 'raw' } } }]),
  ],
  ['HS2119', '# start\n@nvl\n    ```\n    raw\n    ```'],
  ['HS2120', '# start\n@nvl\n    - item'],
  ['HS2121', '# start\n@choice\n    text'],
  ['HS2122', '# start\n@choice\n    @on timeout x'],
  ['HS2123', '# start\n@on click'],
  ['HS2124', '# start\n@break'],
  ['HS2125', '# start\n@resolve value'],
  ['HS2126', '# start\n@music a loop=true'],
  ['HS2127', '# start\n@end as result'],
  ['HS2128', '# start\n@scene a wait nowait'],
  ['HS2129', '@data a.b from "file"'],
  ['HS2130', '@state bad=1'],
  ['HS2131', '@data a from $("file")'],
  ['HS2132', '# start\ntext{@set}'],
  ['HS2133', '# start\n@match 1\n    - *\n    - 1'],
  ['HS2201', '@state\n    a = 1\n    a = 2'],
  ['HS2202', '# start\n@if absent'],
  ['HS2203', '# start\n-> absent'],
  ['HS2204', '# start\n$ absent()'],
  ['HS2205', '@data a from "file"\n# start\n$ a.x = 1'],
  ['HS2206', '@state\n    a = 1 + 2'],
  ['HS2207', '# start\n@show absent'],
  ['HS2208', '# start\n@call start(1)'],
  ['HS2209', '# start\n-> other\n# other(p)'],
  ['HS2210', '# start\n@jump start()'],
  ['HS2211', '# start\n$ a.b()'],
  ['HS2212', '# start\n$ len()'],
  ['HS2213', '# start\n@show hina.absent'],
  ['HS2214', '# start\nhina.smile.blush: text'],
  ['HS2215', '# start\nhina ~absent: text'],
  ['HS2216', '# start\n@scene a with absent'],
  ['HS2217', '# start\n@scene absent', { ...testEnvironment(), assets: () => false }],
  ['HS2218', '# start\n$ len(give("x"))'],
  [
    'HS2219',
    '# start\n@reactive $(random())',
    testEnvironment([
      {
        id: 'effectTests',
        version: '1',
        commands: { reactive: { args: { value: { type: 'any', positional: 0, reactive: true } } } },
      },
    ]),
  ],
  ['HS2220', '# start\n文字 {$random()}'],
  ['HS2301', '# start\ntext{absent}'],
  ['HS2302', '# start\n时间：八点'],
  ['HS2303', '# start\n时间:\n    八点'],
  ['HS2304', '# start\ntext{@nvl}'],
  ['HS2305', '# start\ntext{b}'],
  ['HS2306', '# start\ntext{b=1}x{/b}'],
  ['HS2401', '# start\n-> helper [reset]\n# helper\ntext'],
  ['HS2402', '# _title\n@end'],
]
it.each(sourceCases)(
  'locates source diagnostic %s in a nonempty file range for its dedicated case',
  (code, text, env) => {
    const result = compile({ files: [{ path: 'test.hoshi', text }], env: env ?? testEnvironment() })
    expect(result.problems).toEqual([])
    const diagnostic = result.diagnostics.find((d) => d.code === code)
    expect(diagnostic, JSON.stringify(result.diagnostics)).toBeDefined()
    expect(diagnostic?.file).toBe('test.hoshi')
    expect(diagnostic?.range.start).toBeGreaterThanOrEqual(0)
    expect(diagnostic?.range.end).toBeGreaterThan(diagnostic?.range.start ?? 0)
    expect(diagnostic?.range.end).toBeLessThanOrEqual(text.length)
    expect(diagnostic?.severity).toBe(code === 'HS2302' ? 'info' : 'error')
  },
)
const problemCases: [string, PluginSchemas[], Record<string, string>?][] = [
  [
    'HS2140',
    [
      { id: 'p', version: '1' },
      { id: 'p', version: '2' },
    ],
  ],
  ['HS2141', [{ id: 'core', version: '1' }]],
  ['HS2142', [{ id: 'p', version: '1', commands: { jump: {} } }]],
  [
    'HS2143',
    [
      {
        id: 'p',
        version: '1',
        commands: {
          cmd: { args: { arg: { type: 'string', preposition: 'as' as ArgSchema['preposition'] } } },
        },
      },
    ],
  ],
  ['HS2144', [], { alias: 'missing.command' }],
  [
    'HS2146',
    [
      {
        id: 'p',
        version: '1',
        commands: { c: { args: { a: { type: 'any', default: Infinity } } } },
      },
    ],
  ],
  ['HS2148', [{ id: 'p', version: '1', functions: { len: { minArgs: 0 } } }]],
  ['HS2147', [{ id: 'p', version: '1', commands: { c: { waits: 'yes' as never } } }]],
  [
    'HS2145',
    [{ id: 'p', version: '1', functions: { f: { minArgs: 0, effect: 'bad' as 'read' } } }],
  ],
]
it.each(problemCases)(
  'returns registry problem %s separately without a fabricated source location and omits program',
  (code, plugins, aliases) => {
    const registry = createRegistry(plugins, aliases)
    expect(registry.problems).toHaveLength(1)
    expect(registry.problems[0]?.code).toBe(code)
    expect(registry.problems[0]).not.toHaveProperty('range')
    expect(registry.problems[0]).not.toHaveProperty('file')
    if (code !== 'HS2144') expect(registry.problems[0]?.plugin).toBe(plugins[0]?.id)
    const result = compile({
      files: [{ path: 'test.hoshi', text: '# start\n@end' }],
      env: { registry, characters: {} },
    })
    expect(result.problems).toEqual(registry.problems)
    expect(result.diagnostics).toEqual([])
    expect(result.program).toBeUndefined()
  },
)
it('covers every HS2xxx code with a dedicated source or registry problem case', () => {
  const codes = [...sourceCases, ...problemCases].map(([code]) => code).sort()
  expect(new Set(codes).size).toBe(codes.length)
  expect(codes).toEqual(
    Object.values(DiagnosticCode)
      .filter((code) => code.startsWith('HS2'))
      .sort(),
  )
})
it('generates parameterized messages from central definitions without exposing internal CST node names', () => {
  const result = compile({
    files: [{ path: 'test.hoshi', text: '# start\n@end a ending=b' }],
    env: testEnvironment(),
  })
  expect(result.diagnostics[0]?.message).toBe(DiagnosticMessages.HS2112({ name: 'ending' }))
  expect(
    sourceCases
      .flatMap(
        ([, text, env]) =>
          compile({ files: [{ path: 'test.hoshi', text }], env: env ?? testEnvironment() })
            .diagnostics,
      )
      .every((d) => !/PropertyLine|ListItem|CommandLine|RawBlock/.test(d.message)),
  ).toBe(true)
})
it('uses the label parameter diagnostic for invalid label argument types', () => {
  const result = compile({
    files: [{ path: 'test.hoshi', text: '# start\ntext{color=red}x{/color}' }],
    env: testEnvironment(),
  })
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS2306'])
  expect(result.diagnostics[0]?.range).toEqual({ start: 19, end: 22 })
})
