import { expect, it } from 'vitest'
import type { CommandSchema, PluginSchemas } from '../bind/registry'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { compiled, firstNode } from '../test-support'
import { canonicalJson, fnv1a64 } from './hash'
import { locate } from './source-map'

it('hashes UTF-8 bytes with FNV-1a into 16 hex digits and sorts JSON keys recursively', () => {
  expect(fnv1a64('')).toBe('cbf29ce484222325')
  expect(fnv1a64('a')).toBe('af63dc4c8601ec8c')
  expect(fnv1a64('foobar')).toBe('85944171f73967e8')
  for (const text of ['中文', '🌟', '\ud800', '\udfff']) {
    let expected = 0xcbf29ce484222325n
    for (const byte of Buffer.from(text, 'utf8'))
      expected = BigInt.asUintN(64, (expected ^ BigInt(byte)) * 0x100000001b3n)
    expect(fnv1a64(text)).toBe(expected.toString(16).padStart(16, '0'))
  }
  expect(canonicalJson({ z: [{ b: 1, a: true }], a: null })).toBe(
    '{"a":null,"z":[{"a":true,"b":1}]}',
  )
})
it('preserves execution signatures across sibling insertions, label renames and dialogue edits', () => {
  const original = firstNode(compiled('# start\n原文'))
  const edited = compiled('# renamed\n前插\n修改')
  expect(edited.labels.renamed?.body[1]?.sig).toBe(original.sig)
  expect(edited.labels.renamed?.body[1]?.id).not.toBe(original.id)
})
it('excludes dynamic text expressions from signatures and includes ordinary string data', () => {
  const a = firstNode(compiled('# start\n@title "{$1}"'))
  const b = firstNode(compiled('# start\n@title $(2)'))
  expect(a.sig).toBe(b.sig)
  const play = (answer: string): string =>
    firstNode(compiled(`# start\n@play code_lock answer="${answer}"`)).sig
  expect(play('1234')).not.toBe(play('5678'))
})
it('preserves signatures across plugin default and version changes and omits defaults from IR', () => {
  const plugin = (defaultValue: number): PluginSchemas => {
    const args = { amount: { type: 'number' as const, default: defaultValue } }
    const schema: CommandSchema = { args }
    return { id: 'custom', version: String(defaultValue), commands: { custom: schema } }
  }
  const a = firstNode(compiled('# start\n@custom', testEnvironment([plugin(1)])))
  const b = firstNode(compiled('# start\n@custom', testEnvironment([plugin(2)])))
  expect(a.args).toEqual({})
  expect(a.sig).toBe(b.sig)
})
it('changes signatures for edits to non-text arguments, modifiers, wait overrides, result names and conditions', () => {
  const sig = (text: string): string => firstNode(compiled(`# start\n${text}`)).sig
  expect(sig('@wait 1s')).not.toBe(sig('@wait 2s'))
  expect(sig('-> start')).not.toBe(sig('-> start [reset]'))
  expect(sig('@scene a')).not.toBe(sig('@scene a nowait'))
  expect(sig('@play inspect as x')).not.toBe(sig('@play inspect as y'))
  expect(sig('@if true')).not.toBe(sig('@if false'))
})
it('includes only ancestor ops and slot kinds in slot paths and omits indices, IDs and labels', () => {
  const body = firstNode(compiled('# start\n@nvl\n    @end')).body?.[0]?.sig
  const branch = firstNode(compiled('# start\n@if true\n    @end')).branches?.[0]?.body[0]?.sig
  const item = firstNode(compiled('# start\n@choice\n    - a\n        @end')).items?.[0]?.body[0]
    ?.sig
  const handler = firstNode(compiled('# start\n@choice\n    @on timeout\n        @end'))
    .handlers?.[0]?.body[0]?.sig
  expect(new Set([body, branch, item, handler]).size).toBe(4)
  const shifted = firstNode(
    compiled('# different\n@choice\n    - first\n    - changed\n        @end'),
    'different',
  ).items?.[1]?.body[0]?.sig
  expect(shifted).toBe(item)
  const otherBranch = firstNode(compiled('# start\n@if false\n@else\n    @end')).branches?.[1]
    ?.body[0]?.sig
  expect(otherBranch).toBe(branch)
})
it('preserves node signatures when text option wording changes', () => {
  expect(firstNode(compiled('# start\n@choice\n    - a')).sig).toBe(
    firstNode(compiled('# start\n@choice\n    - b')).sig,
  )
})
it('uses half-open header ranges in locate and favors the innermost branch, item or handler', () => {
  const source =
    '# start\n@if true // comment\n    @choice\n        - 🌟选项\n            @end\n        @on timeout\n            @end'
  const program = compiled(source)
  const conditional = firstNode(program)
  const choice = conditional.branches?.[0]?.body[0]
  expect(locate(program, 'test.hoshi', source.indexOf('@if'))).toBe(conditional.branches?.[0]?.id)
  expect(locate(program, 'test.hoshi', source.indexOf('@choice'))).toBe(choice?.id)
  expect(locate(program, 'test.hoshi', source.indexOf('🌟') + 1)).toBe(choice?.items?.[0]?.id)
  expect(locate(program, 'test.hoshi', source.indexOf('@on'))).toBe(choice?.handlers?.[0]?.id)
  expect(locate(program, 'test.hoshi', source.indexOf('//'))).toBeUndefined()
  expect(locate(program, 'test.hoshi', source.indexOf('@choice') - 1)).toBeUndefined()
  expect(locate(program, 'other.hoshi', 12)).toBeUndefined()
  expect(locate(program, 'test.hoshi', source.length)).toBeUndefined()
  expect(conditional.src).toEqual({ f: 0, s: 8, e: 16 })
})
it('orders files and objects deterministically and round-trips IR losslessly through JSON', () => {
  const files = [
    { path: 'b', text: '# b\n@end' },
    { path: 'a', text: '# a\n@end' },
  ]
  const a = compile({ files, env: testEnvironment() }).program
  const b = compile({ files: [...files].reverse(), env: testEnvironment() }).program
  expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  expect(Object.keys(a?.labels ?? {})).toEqual(['a', 'b'])
  expect(JSON.parse(JSON.stringify(a))).toEqual(a)
})
