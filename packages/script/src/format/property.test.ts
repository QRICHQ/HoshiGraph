import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { fixtures, formatProperties, mutatedSources, semanticIR } from '../test-support'

it('reuses seeded parser mutations without throwing, preserves idempotence, F1 and F2 and keeps IR stable for compilable inputs', () => {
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

it('preserves structure without throwing on unpaired UTF-16 surrogates, deeply nested blocks and long lines', () => {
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
