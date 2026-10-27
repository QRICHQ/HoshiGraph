import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { fixtures, formatProperties, mutatedSources, semanticIR } from '../test-support'

it('复用解析器种子变异：不抛出、幂等、F1、F2，成功编译输入的 IR 不变', () => {
  const seed = 0x48534849
  const env = testEnvironment()
  let iteration = 0
  for (const text of [...fixtures.map((f) => f.text), ...mutatedSources(seed, 2500)]) {
    try {
      const output = formatProperties(text)
      const before = compile({ files: [{ path: 'test.hoshi', text }], env })
      if (before.program) {
        const after = compile({ files: [{ path: 'test.hoshi', text: output }], env })
        expect(after.program).toBeDefined()
        if (after.program) expect(semanticIR(after.program)).toEqual(semanticIR(before.program))
      }
    } catch (cause) {
      throw new Error(`seed=${seed}, iteration=${iteration}, input=${JSON.stringify(text)}`, {
        cause,
      })
    }
    iteration++
  }
}, 60000)

it('半截 UTF-16、极深块和超长行不抛出且保持结构', () => {
  for (const text of [
    '\u0000\uffff\ud800\udc00',
    '@',
    '$',
    '#',
    '->',
    '@x a=',
    '@x "\\',
    '{',
    '\ufeff',
    `$ x = ${'('.repeat(2000)}1${')'.repeat(2000)}`,
    `$ x = ${'a + '.repeat(2000)}a`,
    Array.from({ length: 300 }, (_, i) => `${' '.repeat(i)}@a`).join('\n'),
    '{b}'.repeat(70000),
  ])
    formatProperties(text)
}, 60000)
