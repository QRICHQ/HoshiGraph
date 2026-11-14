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
  ['普通指令默认继续', '@show hina', true],
  ['end 从不继续', '@end', false],
  ['if 没有 else', '@if true\n    -> done', true],
  [
    'if elif else 全跳转',
    '@if true\n    -> done\n@elif false\n    -> done\n@else\n    -> done',
    false,
  ],
  ['if 存在继续的分支', '@if true\n    -> done\n@else\n    @wait', true],
  ['match 没有通配', '@match 1\n    - 1\n        -> done', true],
  ['match 通配带条件', '@match 1\n    - * [if true]\n        -> done', true],
  ['match 无条件通配', '@match 1\n    - *\n        -> done', false],
  ['choice 全跳转', '@choice\n    - A\n        -> done\n    - B\n        -> done', false],
  ['choice 全条件项', '@choice\n    - A [if true]\n        -> done', true],
  [
    'choice 超时处理器继续',
    '@choice\n    - A\n        -> done\n    @on timeout\n        @wait',
    true,
  ],
  ['choice 只有处理器', '@choice\n    @on timeout\n        -> done', true],
  ['空列表项继续', '@choice\n    - A', true],
  ['room 没有 resolve', '@room r', false],
  ['room 的处理器包含 resolve', '@room r\n    @on enter\n        @resolve', true],
  [
    'resolve 存在即可不检查可达性',
    '@room r\n    @on enter\n        -> done\n        @resolve',
    true,
  ],
  ['resolve 越过核心祖先', '@room r\n    @if true\n        @resolve', true],
  ['嵌套插件拥有 resolve', '@room r\n    @nvl\n        @resolve', false],
  ['parallel 块末尾跳转', '@parallel\n    -> done', false],
  ['nvl 块末尾跳转', '@nvl\n    -> done', false],
  ['空 body 可继续', '@nvl', true],
  ['未声明 flow 的插件块继续', '@debate "x"\n    -> done', true],
  ['for 默认继续', '@for x in ([1])\n    @break', true],
  ['序列先结束后仍有语句', '@end\n@wait', false],
] as const)('控制流：%s', (_name, body, completes) => {
  const result = analyze(`# start\n${body}\n# done\n@end`, 'start')
  expect(result.errors).toEqual(completes ? ['start'] : [])
})

it('没有入口时仅 reset 目标及其跳转闭包为 NC，普通 start 不自动成为入口', () => {
  expect(analyze('# start\n@wait')).toEqual({ outside: [], inside: [], errors: [] })
  expect(analyze('# start\n-> target [reset]\n# target\n-> final\n# final\n@wait')).toEqual({
    outside: ['final', 'target'],
    inside: [],
    errors: ['final'],
  })
})
it('显式入口和不存在的入口，以及静态跳转闭包', () => {
  const text = '# start\n-> other\n# other\n-> last\n# last'
  expect(analyze(text, 'start').outside).toEqual(['last', 'other', 'start'])
  expect(analyze(text, 'other').outside).toEqual(['last', 'other'])
  expect(analyze(text, 'missing')).toEqual({ outside: [], inside: [], errors: [] })
})
it('仅被调用的标签允许贯穿，同时被跳转和调用的标签报错', () => {
  const text = '# start\n@call helper\n@end\n# helper\n@wait'
  expect(analyze(text, 'start')).toEqual({ outside: ['start'], inside: ['helper'], errors: [] })
  expect(analyze(text.replace('@end', '-> helper'), 'start')).toEqual({
    outside: ['helper', 'start'],
    inside: ['helper'],
    errors: ['helper'],
  })
})
it('MC 跳转闭包不经过 reset，动态 call 和 jump 不产生边，标题是 MC 根', () => {
  const text =
    '# start\n@call $("dynamic")\n-> $("dynamic")\n# _title\n-> helper\n# helper\n-> outside [reset]\n# outside\n@end'
  expect(analyze(text)).toEqual({
    outside: ['outside'],
    inside: ['_title', 'helper'],
    errors: ['', ''],
  })
})
it('块体、分支、列表项及处理器里的跳转都形成段落边，死代码也保留', () => {
  const text =
    '# start\n@nvl\n    -> a\n@if true\n    -> b\n@choice\n    - A\n        -> c\n    @on timeout\n        -> d\n# a\n@end\n# b\n@end\n# c\n@end\n# d\n@end'
  expect(analyze(text, 'start').outside).toEqual(['a', 'b', 'c', 'd', 'start'])
})
it('HS2401 使用最后顶层语句头部，空标签使用标签头部并映射文件索引', () => {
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
it('已有错误或注册表问题时跳过 flow，但源 lint 仍运行', () => {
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
it('四份样例以完整项目编译，不带入口及显式 start 均无控制流或 lint 诊断', () => {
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
