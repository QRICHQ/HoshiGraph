import { expect, expectTypeOf, it } from 'vitest'
import { DiagnosticCode } from './diagnostics'
import { createRegistry, isIdentifier, type LintCode, lintCodes } from './index'

it.each(['std-vn', 'a.b', '', 'core', '1a', 'a\n'])(
  'rejects plugin identifier %s with HS2141',
  (id) => {
    expect(createRegistry([{ id, version: '1' }]).problems.map((problem) => problem.code)).toEqual([
      'HS2141',
    ])
  },
)
it('accepts the full Unicode identifier grammar and rejects trailing characters', () => {
  for (const text of ['a', '_', '日菜', '变量2', 'é']) expect(isIdentifier(text)).toBe(true)
  for (const text of ['', 'a.b', 'a-b', '1a', ' a', 'a ', 'a\n', '😀'])
    expect(isIdentifier(text)).toBe(false)
})
it('keeps lintCodes in sync with LintCode and the diagnostic definitions', () => {
  expectTypeOf<(typeof lintCodes)[number]>().toEqualTypeOf<LintCode>()
  expect([...lintCodes].sort()).toEqual(
    Object.values(DiagnosticCode)
      .filter((code) => code.startsWith('HS41'))
      .sort(),
  )
  expect(new Set(lintCodes).size).toBe(lintCodes.length)
})
