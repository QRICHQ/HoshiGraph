import { expect, expectTypeOf, it } from 'vitest'
import { DiagnosticCode } from './diagnostics'
import { createRegistry, isIdentifier, type LintCode, lintCodes } from './index'

it.each(['std-vn', 'a.b', '', 'core', '1a', 'a\n'])('插件标识符 %s 被 HS2141 拒绝', (id) => {
  expect(createRegistry([{ id, version: '1' }]).problems.map((problem) => problem.code)).toEqual([
    'HS2141',
  ])
})
it('标识符使用完整 Unicode 语法，不接受尾随字符', () => {
  for (const text of ['a', '_', '日菜', '变量2', 'é']) expect(isIdentifier(text)).toBe(true)
  for (const text of ['', 'a.b', 'a-b', '1a', ' a', 'a ', 'a\n', '😀'])
    expect(isIdentifier(text)).toBe(false)
})
it('lintCodes 与 LintCode 和已有诊断定义保持同一集合', () => {
  expectTypeOf<(typeof lintCodes)[number]>().toEqualTypeOf<LintCode>()
  expect([...lintCodes].sort()).toEqual(
    Object.values(DiagnosticCode)
      .filter((code) => code.startsWith('HS41'))
      .sort(),
  )
  expect(new Set(lintCodes).size).toBe(lintCodes.length)
})
