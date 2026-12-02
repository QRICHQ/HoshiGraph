import { expect, it } from 'vitest'
import { type CompileInput, compile } from '../compile'
import { diagnosticSeverity } from '../diagnostics'
import { applyFixes } from '../edit'
import { parse } from '../parser/parse'
import { testEnvironment } from '../test-environment'
import type { LintCode } from './types'

function lint(
  text: string,
  options: Partial<Omit<CompileInput, 'files'>> = {},
): ReturnType<typeof compile> {
  return compile({ files: [{ path: 'test.hoshi', text }], env: testEnvironment(), ...options })
}
it.each([
  ['show hina at left', true],
  ['wait for me', false],
  ['show me the way', false],
  ['hina: show hina at left', false],
  ['\\show hina at left', false],
  ['not_a_command', false],
  ['show hina at nowhere', false],
  ['show hina [bad]', false],
  ['show hina [if true]', false],
  ['wait "broken', false],
  ['end', true],
  ['hotspot door', true],
  ['nvl', true],
] as const)('uses real parsing and binding for HS4101 in %s', (text, warns) => {
  const source = `# start\n${text}`
  const diagnostics = lint(source).diagnostics.filter((d) => d.code === 'HS4101')
  expect(diagnostics).toHaveLength(warns ? 1 : 0)
  if (warns) {
    expect(diagnostics[0]?.range).toEqual({ start: 8, end: source.length })
    expect(
      applyFixes(
        source,
        diagnostics.flatMap((d) => (d.fix ? [d.fix] : [])),
      ),
    ).toBe(`# start\n@${text}`)
  }
})
it('skips HS4101 for ambiguous short names and recognizes fully qualified names', () => {
  const env = testEnvironment([{ id: 'other', version: '1', commands: { show: {} } }])
  expect(lint('# start\nshow hina at left', { env }).diagnostics).toEqual([])
  expect(lint('# start\nstage.show hina at left', { env }).diagnostics[0]?.code).toBe('HS4101')
})

it.each([
  ['set x += 1', true],
  ['set missing += 1', false],
  ['if x > 0', true],
  ['if missing > 0', false],
  ['for item in (x)', true],
  ['for item in (missing)', false],
  ['match x', true],
  ['match missing', false],
  ['call target(1)', true],
  ['call target()', false],
] as const)('shares command header binding with the compiler for HS4101 in %s', (header, valid) => {
  const prefix = '@state\n    x = 1\n# start\n'
  const suffix = '\n# target(arg)\n@end'
  const probe = lint(`${prefix}${header}${suffix}`)
  expect(probe.diagnostics.map((d) => d.code)).toEqual(valid ? ['HS4101'] : [])
  const actual = lint(`${prefix}@${header}${suffix}`)
  expect(actual.diagnostics.some((d) => d.severity === 'error')).toBe(!valid)
})
it('reuses globals and labels for HS4101 scratch binding while missing locals only suppress findings and leave diagnostics intact', () => {
  const source = '@state\n    x = 1\n# start\ncall .local\nif x > 0\ncall missing\n## local\n@end'
  const result = lint(source)
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS4101', 'HS4101'])
  expect(result.program).toBeDefined()
  expect(lint('# start\n@for x in ([1])\n    if x').diagnostics).toEqual([])
})
it.each([
  ['@show hina', 'a command'],
  ['$ x = 1', 'a state change'],
  ['-> next', 'a jump'],
  ['- option', 'a list item'],
  ['# next', 'a label'],
  ['.blush @x', undefined],
  ['\\@x', undefined],
  ['ordinary dialogue', undefined],
] as const)('uses the parser to classify speaker block content for HS4102 in %s', (text, kind) => {
  const result = lint(`# start\nhina:\n    ${text}`)
  const warnings = result.diagnostics.filter((d) => d.code === 'HS4102')
  expect(warnings).toHaveLength(kind ? 1 : 0)
  if (kind) {
    expect(warnings[0]?.message).toContain(`would be ${kind}`)
    expect(warnings[0]?.fix).toBeUndefined()
    expect(warnings[0]?.range).toEqual({ start: 18, end: 18 + text.length })
  }
})
it.each([
  ['outside', '', true],
  ['.local', '', false],
  ['helper', '', false],
  ['outside', ' [reset]', false],
] as const)('checks HS4103 for call frames and NC targets in %s%s', (target, mod, warns) => {
  const text = `# start\n@call called\n-> outside\n# called\n-> ${target}${mod}\n## local\n@end\n# helper\n@end\n# outside\n@end`
  const result = lint(text, { entry: 'start' })
  expect(result.diagnostics.map((d) => d.code)).toEqual(warns ? ['HS4103'] : [])
})
it('runs HS4103 after flow errors and skips it after earlier phase errors', () => {
  const source = '# start\n@call called\n-> outside\n# called\n-> outside\n# outside'
  expect(lint(source, { entry: 'start' }).diagnostics.map((d) => d.code)).toEqual([
    'HS2401',
    'HS4103',
  ])
  expect(lint(`${source}\n@unknown`, { entry: 'start' }).diagnostics.map((d) => d.code)).toEqual([
    'HS2101',
  ])
})
it('fixes only recovery node punctuation for HS4104 and preserves unmarked characters between the endpoints', () => {
  const source = '# start\n@shape rect(840，620)\n@shape Ａ、Ｂ　“Ｃ”！'
  const warnings = lint(source).diagnostics.filter((d) => d.code === 'HS4104')
  expect(warnings).toHaveLength(2)
  const fixed = applyFixes(
    source,
    warnings.flatMap((d) => (d.fix ? [d.fix] : [])),
  )
  expect(fixed).toBe('# start\n@shape rect(840,620)\n@shape Ａ,B "C"!')
  expect(parse(fixed.split('\n').slice(0, 2).join('\n')).diagnostics).toEqual([])
  expect(warnings[0]?.range).toEqual({ start: source.indexOf('，'), end: source.indexOf('，') + 1 })
})
it('leaves narration and strings untouched for HS4104 and ignores fullwidth characters outside Error/Unknown', () => {
  expect(lint('# start\n中文，叙述“全角”\n@say "rect(840，620)"').diagnostics).toEqual([])
  const source = '# start\n@shape rect(1，ascii，2)'
  const warning = lint(source).diagnostics.find((d) => d.code === 'HS4104')
  expect(warning?.fix?.newText).toBe(',ascii,')
})
it.each(['off', 'info', 'warning', 'error'] as const)(
  'applies lint level override %s and blocks program and lock output at error level',
  (severity) => {
    const result = lint('# start\nshow hina at left', { lint: { severity: { HS4101: severity } } })
    expect(result.diagnostics).toHaveLength(severity === 'off' ? 0 : 1)
    if (severity !== 'off') expect(result.diagnostics[0]?.severity).toBe(severity)
    if (severity === 'error') {
      expect(result.program).toBeUndefined()
      expect(result.locks).toEqual([])
      expect(result.ids).toBeUndefined()
    } else {
      expect(result.program).toBeDefined()
      expect(result.locks).toHaveLength(1)
    }
  },
)
it('reads default lint levels from the diagnostic table and excludes control flow errors from override keys', () => {
  for (const code of ['HS4101', 'HS4102', 'HS4103', 'HS4104'] satisfies LintCode[])
    expect(diagnosticSeverity(code)).toBe('warning')
  expect(diagnosticSeverity('HS2401')).toBe('error')
  expect(diagnosticSeverity('HS4001')).toBe('error')
  const options: NonNullable<CompileInput['lint']> = {
    severity: {
      // @ts-expect-error Control-flow diagnostics cannot be disabled.
      HS2401: 'off',
    },
  }
  expect(options).toBeDefined()
})
