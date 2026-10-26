import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { compiled, firstNode } from '../test-support'

function codes(body: string): string[] {
  return compile({ files: [{ path: 'a', text: body }], env: testEnvironment() }).diagnostics.map(
    (d) => d.code,
  )
}
it('for 变量只在循环体及其后代可见，不污染循环外部和其他标签', () => {
  const program = compiled('# start\n@for v in ([1,2])\n    @if v\n        @continue\n    @break')
  expect(firstNode(program).body?.[0]?.branches?.[0]?.cond).toEqual({ var: 'v', scope: 'local' })
  expect(codes('# start\n@for v in ([])\n    @end\n@if v')).toContain('HS2202')
  expect(codes('# start\n@for v in v\n    @end')).toContain('HS2202')
  expect(codes('# start\n@for v in ([])\n    @end\n# other\n@break')).toContain('HS2124')
})
it('as 结果只在同一块的后续兄弟及其后代可见', () => {
  compiled('# start\n@play inspect as result\n@if result\n    @title "{$result}"')
  expect(codes('# start\n@if result\n@play inspect as result')).toContain('HS2202')
  expect(codes('# start\n@if true\n    @play inspect as result\n@if result')).toContain('HS2202')
  expect(codes('# start\n@debate topic as result\n    @if result')).toContain('HS2202')
  expect(codes('# start\n@play inspect as result\n# other\n@if result')).toContain('HS2202')
})
it('结果在后续 item 和 handler 可见，在先前 item 中不可见', () => {
  const env = testEnvironment([
    {
      id: 'test',
      version: '1',
      commands: { menu: { body: 'script', items: { label: 'text' }, events: { click: {} } } },
    },
  ])
  const program = compiled(
    '# start\n@menu\n    @play inspect as x\n    - {$x}\n        @if x\n    @on click\n        @if x',
    env,
  )
  expect(firstNode(program).items?.[0]?.label).toEqual({
    text: [{ expr: { var: 'x', scope: 'local' } }],
  })
  const early = compile({
    files: [{ path: 'a', text: '# start\n@menu\n    - {$x}\n    @play inspect as x' }],
    env,
  })
  expect(early.diagnostics.map((d) => d.code)).toContain('HS2202')
})
it('标签参数可读但只在该标签中有效，局部标签不继承全局标签参数', () => {
  compiled('# start(p)\n@title "{$p}"')
  expect(codes('# start(p)\n@end\n## local\n@if p')).toContain('HS2202')
  expect(codes('# start(p)\n$ p = 1')).toContain('HS2205')
})
it.each([
  '@state\n    p = 1\n# start(p)\n@end',
  '# start(p,p)\n@end',
  '# start(p)\n@for p in ([])',
  '# start\n@for p in ([])\n    @for p in ([])',
  '@state\n    p = 1\n# start\n@play inspect as p',
  '# start\n@play inspect as p\n@if true\n    @play inspect as p',
])('局部变量不能遮蔽全局或外层局部：%s', (source) => {
  expect(codes(source)).toContain('HS2201')
})
it('互不相交的分支和循环可以使用相同局部名字', () => {
  compiled(
    '# start\n@if true\n    @play inspect as x\n@else\n    @play inspect as x\n@for v in ([])\n@for v in ([])',
  )
})
it('跨文件全局重复、同全局下局部重复都报错但不抛异常', () => {
  expect(codes('# start\n@end\n# start\n@end')).toContain('HS2201')
  expect(codes('# start\n## local\n@end\n## local\n@end')).toContain('HS2201')
  const result = compile({
    files: [
      { path: 'b', text: '@state\n    x = 1\n# b' },
      { path: 'a', text: '@data x from "x.yaml"\n# a' },
    ],
    env: testEnvironment(),
  })
  expect(result.diagnostics.map((d) => d.code)).toContain('HS2201')
})
it('全局、局部、全称标签与参数调用按项目解析', () => {
  const result = compile({
    files: [
      { path: 'b', text: '# other(p)\n@title "{$p}"\n## local\n@end' },
      { path: 'a', text: '# start\n@call other("x")\n-> .local\n## local\n-> other.local' },
    ],
    env: testEnvironment(),
  })
  expect(result.diagnostics).toEqual([])
  expect(result.program?.files).toEqual(['a', 'b'])
  expect(result.program?.labels.start?.body[0]?.args).toEqual({
    target: { ref: 'label', name: 'other' },
    args: { list: [{ lit: 'x' }] },
  })
  expect(result.program?.labels.start?.body[1]?.args.target).toEqual({
    ref: 'label',
    name: 'start.local',
  })
  for (const [call, code] of [
    ['@call other', 'HS2208'],
    ['@call other(1,2)', 'HS2208'],
    ['-> other', 'HS2209'],
  ])
    expect(codes(`# start\n${call}\n# other(p)`)).toContain(code)
  compiled('# start\n@call $("missing")\n-> $("missing")')
})
it('resolve 允许插件 body、item、handler 中使用，不允许在顶层', () => {
  expect(codes('# start\n@resolve ok')).toContain('HS2125')
  compiled(
    '# start\n@debate topic\n    @resolve ok\n    @on timeout\n        @resolve timeout\n@choice\n    - option\n        @resolve chosen',
  )
})
