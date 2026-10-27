import { mkdir, symlink } from 'node:fs/promises'
import path from 'node:path'
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { createRegistry } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { loadProject } from '../project'
import { plugin, tempProject, write } from '../test-support'
import { loadPlugins } from './index'

it('定位普通与 scoped 包，忽略 exports 对 package.json 的隐藏', async () => {
  const { root } = await tempProject()
  await plugin(root, 'plain', { json: { exports: { '.': './hidden.js' } } })
  await plugin(root, '@scope/scoped', { json: { exports: {} } })
  const result = await loadPlugins(root, ['@scope/scoped', 'plain'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins.map((p) => [p.id, p.package, p.dir])).toEqual([
    ['plain', 'plain', path.join(root, 'node_modules/plain')],
    ['scoped', '@scope/scoped', path.join(root, 'node_modules/@scope/scoped')],
  ])
})
it('从父目录 node_modules 定位且诊断路径可以含 ../', async () => {
  const { root } = await tempProject()
  await mkdir(path.join(root, 'nested/project'), { recursive: true })
  await plugin(root, 'parent', { manifest: { engine: '>=99' } })
  const result = await loadPlugins(path.join(root, 'nested/project'), ['parent'])
  expect(result.plugins[0]?.dir).toBe(path.join(root, 'node_modules/parent'))
  expect(result.diagnostics).toMatchObject([
    { code: 'HS5205', file: '../../node_modules/parent/package.json' },
  ])
})
it('同名包使用最近的 node_modules', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { version: '1.0.0' })
  await plugin(path.join(root, 'child'), 'pkg', { version: '2.0.0' })
  expect((await loadPlugins(path.join(root, 'child'), ['pkg'])).plugins[0]?.version).toBe('2.0.0')
})
it('工作区符号链接保留找到的包目录而不 realpath', async () => {
  const { root } = await tempProject()
  await plugin(root, 'real')
  await symlink(path.join(root, 'node_modules/real'), path.join(root, 'node_modules/linked'), 'dir')
  const result = await loadPlugins(root, ['linked'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins[0]?.dir).toBe(path.join(root, 'node_modules/linked'))
})
it('找不到包报告 HS5201', async () => {
  const { root } = await tempProject()
  expect(await loadPlugins(root, ['missing'])).toEqual({
    plugins: [],
    diagnostics: [
      {
        code: 'HS5201',
        severity: 'error',
        message: 'Plugin package missing not found',
        file: 'hoshi.config.ts',
      },
    ],
  })
})
it.each([
  ['缺少 hoshigraph', { json: { hoshigraph: undefined } }],
  ['hoshigraph 不是映射', { json: { hoshigraph: [] } }],
  ['kit 不能作为插件', { manifest: { kind: 'kit' } }],
  ['缺少 id', { manifest: { id: undefined } }],
  ['空 id', { manifest: { id: '' } }],
  ['缺少 engine', { manifest: { engine: undefined } }],
  ['非法 engine', { manifest: { engine: 'not semver' } }],
  ['engine 不是字符串', { manifest: { engine: 1 } }],
  ['非法版本', { version: 'banana' }],
  ['缺少版本', { json: { version: undefined } }],
  ['runtime 不是字符串', { manifest: { runtime: 1 } }],
  ['runtime 为空', { manifest: { runtime: '' } }],
  ['runtime 越出包', { manifest: { runtime: '../outside.js' } }],
  ['runtime 越出到同前缀目录', { manifest: { runtime: '../pkg-other/runtime.js' } }],
  ['runtime 是绝对路径', { manifest: { runtime: '/tmp/outside.js' } }],
  ['依赖不是映射', { manifest: { dependsOn: [] } }],
  ['依赖范围非法', { manifest: { dependsOn: { x: 'banana' } } }],
  ['可选依赖不是映射', { manifest: { optionalDependsOn: 3 } }],
  ['可选范围不是字符串', { manifest: { optionalDependsOn: { x: 2 } } }],
] as const)('清单校验：%s', async (_label, options) => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', options)
  const result = await loadPlugins(root, ['pkg'])
  expect(result.plugins).toEqual([])
  expect(result.diagnostics).toHaveLength(1)
  expect(result.diagnostics[0]).toMatchObject({
    code: 'HS5202',
    file: 'node_modules/pkg/package.json',
  })
})
it('清单 JSON 错误和非法 UTF-8 都归于 HS5202', async () => {
  const { root } = await tempProject()
  await write(root, 'node_modules/json/package.json', '{')
  await write(root, 'node_modules/bytes/package.json', new Uint8Array([0xff]))
  const result = await loadPlugins(root, ['json', 'bytes'])
  expect(result.plugins).toEqual([])
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5202', 'HS5202'])
})
it('所有清单字段错误收集完才返回，不执行 runtime', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', {
    version: 'bad',
    manifest: { kind: 'kit', engine: 2, runtime: '../bad.js', dependsOn: { x: false } },
    runtime: 'throw new Error("must not import")',
  })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.diagnostics.map((d) => d.code)).toEqual(Array(5).fill('HS5202'))
  expect(result.plugins).toEqual([])
})
it('无 runtime 插件只有 id 和 version，未知清单字段被忽略', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { manifest: { future: { anything: true } } })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins[0]?.schemas).toEqual({ id: 'pkg', version: '1.0.0' })
  expect(result.plugins[0]).not.toHaveProperty('definition')
})
it('runtime 成功加载并收集 schema，定义保留运行时函数', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', {
    runtime: `export default {id:'pkg', setup(api){api.command('speak',{args:{text:{type:'text'}},run(){}});api.fn('count',{minArgs:0,call(){return 1}})}}`,
  })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins[0]?.schemas).toEqual({
    id: 'pkg',
    version: '1.0.0',
    commands: { speak: { args: { text: { type: 'text' } } } },
    functions: { count: { minArgs: 0 } },
  })
  expect(result.plugins[0]?.definition?.setup).toBeTypeOf('function')
})
it.each([
  ['导入执行抛出', 'throw new Error("import failure")', 'HS5203'],
  ['没有默认导出', 'export const named = {}', 'HS5204'],
  ['默认值非对象', 'export default null', 'HS5204'],
  ['缺少 setup', "export default {id:'pkg'}", 'HS5204'],
  ['id 不一致', "export default {id:'other',setup(){throw new Error('must not run')}}", 'HS5204'],
  ['setup 抛出', "export default {id:'pkg',setup(){throw new Error('setup failure')}}", 'HS5204'],
  [
    '重复注册',
    "export default {id:'pkg',setup(api){api.command('x',{});api.command('x',{})}}",
    'HS5204',
  ],
] as const)('runtime 失败按阶段诊断：%s', async (_label, runtime, code) => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { runtime })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.plugins).toEqual([])
  expect(result.diagnostics).toHaveLength(1)
  expect(result.diagnostics[0]).toMatchObject({ code, file: 'node_modules/pkg/package.json' })
})
it('缺失 runtime 文件报告导入失败', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { manifest: { runtime: './missing.js' } })
  expect((await loadPlugins(root, ['pkg'])).diagnostics.map((d) => d.code)).toEqual(['HS5203'])
})
it('异步 setup 报 HS5204，拒绝的 Promise 不产生未处理拒绝', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', {
    runtime:
      "export default {id:'pkg',async setup(api){await Promise.resolve();api.command('late',{});throw new Error('async failure')}}",
  })
  const unhandled: unknown[] = []
  const handler = (reason: unknown): void => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', handler)
  try {
    const result = await loadPlugins(root, ['pkg'])
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(result.plugins).toEqual([])
    expect(result.diagnostics).toMatchObject([
      {
        code: 'HS5204',
        message: 'Plugin pkg has an invalid definition: setup must be synchronous',
      },
    ])
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', handler)
  }
})
it('引擎不兼容报告当前版本且 schema 仍进入环境', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', "export default {plugins:['pkg']}")
  await plugin(root, 'pkg', {
    manifest: { engine: '>=99' },
    runtime: "export default {id:'pkg',setup(api){api.command('speak',{})}}",
  })
  const loaded = await loadProject(root)
  expect(loaded.diagnostics).toMatchObject([
    {
      code: 'HS5205',
      message: `Plugin pkg requires engine >=99; this engine is ${RUNTIME_VERSION}`,
    },
  ])
  expect(loaded.project?.env.registry.commands.has('pkg.speak')).toBe(true)
})
it('必需依赖缺失或加载失败报告 HS5206 并保留依赖者', async () => {
  const { root } = await tempProject()
  await plugin(root, 'owner', { manifest: { dependsOn: { missing: '^1', broken: '^1' } } })
  await plugin(root, 'broken', { manifest: { engine: 'bad' } })
  const result = await loadPlugins(root, ['owner', 'broken'])
  expect(result.plugins.map((p) => p.id)).toEqual(['owner'])
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5202', 'HS5206', 'HS5206'])
})
it.each(['dependsOn', 'optionalDependsOn'] as const)(
  '%s 版本不符报告 HS5207，双方仍然加载',
  async (field) => {
    const { root } = await tempProject()
    await plugin(root, 'owner', { manifest: { [field]: { dependency: '^2' } } })
    await plugin(root, 'dependency')
    const result = await loadPlugins(root, ['owner', 'dependency'])
    expect(result.plugins.map((p) => p.id)).toEqual(['dependency', 'owner'])
    expect(result.diagnostics).toMatchObject([
      { code: 'HS5207', message: 'Plugin owner requires dependency ^2; found 1.0.0' },
    ])
  },
)
it('缺少可选依赖不诊断，预发布依赖版本参与范围比较', async () => {
  const { root } = await tempProject()
  await plugin(root, 'owner', {
    manifest: { dependsOn: { beta: '^1.0.0' }, optionalDependsOn: { missing: '^1' } },
  })
  await plugin(root, 'beta', { version: '1.1.0-beta.1' })
  const result = await loadPlugins(root, ['owner', 'beta'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins.map((p) => p.id)).toEqual(['beta', 'owner'])
})
it('Kahn 每轮按 id 码元选择，必需和存在的可选依赖都参与排序', async () => {
  const { root } = await tempProject()
  await plugin(root, 'a', { manifest: { dependsOn: { z: '*' } } })
  await plugin(root, 'b')
  await plugin(root, 'c', { manifest: { optionalDependsOn: { b: '*' } } })
  await plugin(root, 'z')
  for (const packages of [
    ['z', 'c', 'b', 'a'],
    ['a', 'b', 'c', 'z'],
    ['b', 'a', 'z', 'c'],
  ]) {
    const result = await loadPlugins(root, packages)
    expect(result.diagnostics).toEqual([])
    expect(result.plugins.map((p) => p.id)).toEqual(['b', 'c', 'z', 'a'])
  }
})
it('依赖环报告闭合路径，可排序插件优先，其余按 id 排在最后', async () => {
  const { root } = await tempProject()
  await plugin(root, 'a', { manifest: { dependsOn: { b: '*' } } })
  await plugin(root, 'b', { manifest: { optionalDependsOn: { a: '*' } } })
  await plugin(root, 'c', { manifest: { dependsOn: { a: '*' } } })
  await plugin(root, 'z')
  for (const packages of [
    ['c', 'b', 'z', 'a'],
    ['a', 'z', 'b', 'c'],
  ]) {
    const result = await loadPlugins(root, packages)
    expect(result.plugins.map((p) => p.id)).toEqual(['z', 'a', 'b', 'c'])
    expect(result.diagnostics).toMatchObject([
      { code: 'HS5208', message: 'Plugin dependency cycle: a -> b -> a' },
    ])
  }
})
it('自环单独报告且独立环都被发现', async () => {
  const { root } = await tempProject()
  await plugin(root, 'a', { manifest: { dependsOn: { a: '*' } } })
  await plugin(root, 'b', { manifest: { dependsOn: { c: '*' } } })
  await plugin(root, 'c', { manifest: { dependsOn: { b: '*' } } })
  const result = await loadPlugins(root, ['c', 'a', 'b'])
  expect(result.diagnostics.map((d) => d.message)).toEqual([
    'Plugin dependency cycle: a -> a',
    'Plugin dependency cycle: b -> c -> b',
  ])
})
it('重复 id 仅注册表报告 HS2140，依赖图和版本采用配置中第一个', async () => {
  const { root } = await tempProject()
  await plugin(root, 'one', {
    id: 'shared',
    version: '1.0.0',
    runtime: "export default {id:'shared',setup(api){api.command('first',{})}}",
  })
  await plugin(root, 'two', {
    id: 'shared',
    version: '2.0.0',
    manifest: { dependsOn: { owner: '*' } },
    runtime: "export default {id:'shared',setup(api){api.command('second',{})}}",
  })
  await plugin(root, 'owner', { manifest: { dependsOn: { shared: '^1' } } })
  const result = await loadPlugins(root, ['one', 'owner', 'two'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins.map((p) => p.package)).toEqual(['one', 'two', 'owner'])
  const registry = createRegistry(result.plugins.map((p) => p.schemas))
  expect(registry.problems.map((p) => p.code)).toEqual(['HS2140'])
  expect(registry.plugins.get('shared')).toBe('1.0.0')
  expect(registry.commands.has('first')).toBe(true)
  expect(registry.commands.has('second')).toBe(false)
})
it('id 语法交给注册表，清单不重复报告', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { id: 'std-vn' })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.diagnostics).toEqual([])
  expect(createRegistry(result.plugins.map((p) => p.schemas)).problems.map((p) => p.code)).toEqual([
    'HS2141',
  ])
})

it('缺失插件诊断保留调用者提供的包名来源文件', async () => {
  const { root } = await tempProject()
  const result = await loadPlugins(root, ['missing'], 'node_modules/a-kit/package.json')
  expect(result.diagnostics).toMatchObject([
    { code: 'HS5201', file: 'node_modules/a-kit/package.json' },
  ])
})
