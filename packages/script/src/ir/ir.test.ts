import { expect, it } from 'vitest'
import type { CommandSchema, PluginSchemas } from '../bind/registry'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { compiled, firstNode } from '../test-support'
import { canonicalJson, fnv1a64 } from './hash'
import type { IdInput } from './ids'
import { locate } from './source-map'

it('FNV-1a 使用 UTF-8 字节并产生 16 位十六进制，JSON 递归排序', () => {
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
it('插入兄弟语句、标签改名、台词修改不影响执行签名', () => {
  const original = firstNode(compiled('# start\n原文'))
  const edited = compiled('# renamed\n前插\n修改')
  expect(edited.labels.renamed?.body[1]?.sig).toBe(original.sig)
  expect(edited.labels.renamed?.body[1]?.id).not.toBe(original.id)
})
it('text 类型的动态表达式也不计入签名，普通 string 数据计入', () => {
  const a = firstNode(compiled('# start\n@title "{$1}"'))
  const b = firstNode(compiled('# start\n@title $(2)'))
  expect(a.sig).toBe(b.sig)
  const play = (answer: string): string =>
    firstNode(compiled(`# start\n@play code_lock answer="${answer}"`)).sig
  expect(play('1234')).not.toBe(play('5678'))
})
it('插件默认值和版本更新不改变签名，默认值不进入 IR', () => {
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
it('非文本参数、修饰符、等待覆盖、结果名和条件改变签名', () => {
  const sig = (text: string): string => firstNode(compiled(`# start\n${text}`)).sig
  expect(sig('@wait 1s')).not.toBe(sig('@wait 2s'))
  expect(sig('-> start')).not.toBe(sig('-> start [reset]'))
  expect(sig('@scene a')).not.toBe(sig('@scene a nowait'))
  expect(sig('@play inspect as x')).not.toBe(sig('@play inspect as y'))
  expect(sig('@if true')).not.toBe(sig('@if false'))
})
it('槽位路径只包含祖先 op 和槽种类，不包含下标、ID 或标签', () => {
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
it('文本选项的文字修改不改变节点签名', () => {
  expect(firstNode(compiled('# start\n@choice\n    - a')).sig).toBe(
    firstNode(compiled('# start\n@choice\n    - b')).sig,
  )
})
it('locate 使用半开头部区间，优先返回最内层分支、子项和处理器', () => {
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
it('自定义 ID 分配器收到全部槽种类且重复 ID 被拒绝', () => {
  const inputs: IdInput[] = []
  const text =
    '# start\n@if true\n    @choice\n        - a\n            @end\n        @on timeout\n            @end'
  const result = compile({
    files: [{ path: 'a', text }],
    env: testEnvironment(),
    ids: (input) => {
      inputs.push(input)
      return `id-${inputs.length}`
    },
  })
  expect(result.diagnostics).toEqual([])
  expect(new Set(inputs.map((i) => i.kind))).toEqual(new Set(['node', 'branch', 'item', 'handler']))
  expect(inputs.every((i) => i.file === 'a' && i.label === 'start')).toBe(true)
  expect(() =>
    compile({ files: [{ path: 'a', text }], env: testEnvironment(), ids: () => 'duplicate' }),
  ).toThrow('duplicate id')
})
it('文件排序及对象顺序确定，IR 往返 JSON 后无损', () => {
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
