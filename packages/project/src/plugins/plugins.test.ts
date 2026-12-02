import { mkdir, symlink } from 'node:fs/promises'
import path from 'node:path'
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { createRegistry } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { loadProject } from '../project'
import { plugin, tempProject, write } from '../test-support'
import { loadPlugins } from './index'

it('locates unscoped and scoped packages even when exports hides package.json', async () => {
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
it('locates packages in a parent node_modules and allows ../ in diagnostic paths', async () => {
  const { root } = await tempProject()
  await mkdir(path.join(root, 'nested/project'), { recursive: true })
  await plugin(root, 'parent', { manifest: { engine: '>=99' } })
  const result = await loadPlugins(path.join(root, 'nested/project'), ['parent'])
  expect(result.plugins[0]?.dir).toBe(path.join(root, 'node_modules/parent'))
  expect(result.diagnostics).toMatchObject([
    { code: 'HS5205', file: '../../node_modules/parent/package.json' },
  ])
})
it('resolves duplicate package names from the nearest node_modules', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { version: '1.0.0' })
  await plugin(path.join(root, 'child'), 'pkg', { version: '2.0.0' })
  expect((await loadPlugins(path.join(root, 'child'), ['pkg'])).plugins[0]?.version).toBe('2.0.0')
})
it('preserves the discovered directory of a symlinked workspace package without resolving its real path', async () => {
  const { root } = await tempProject()
  await plugin(root, 'real')
  await symlink(path.join(root, 'node_modules/real'), path.join(root, 'node_modules/linked'), 'dir')
  const result = await loadPlugins(root, ['linked'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins[0]?.dir).toBe(path.join(root, 'node_modules/linked'))
})
it('reports HS5201 when a package cannot be found', async () => {
  const { root } = await tempProject()
  expect(await loadPlugins(root, ['missing'])).toEqual({
    plugins: [],
    projectPlugins: [],
    runtime: {
      commands: {},
      functions: {},
      slices: {},
      plugins: {},
      slots: {},
      views: {},
      settings: {},
      motions: {},
    },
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
  ['a missing hoshigraph field', { json: { hoshigraph: undefined } }],
  ['a non-mapping hoshigraph field', { json: { hoshigraph: [] } }],
  ['a kit declared as a plugin', { manifest: { kind: 'kit' } }],
  ['a missing id', { manifest: { id: undefined } }],
  ['an empty id', { manifest: { id: '' } }],
  ['a missing engine', { manifest: { engine: undefined } }],
  ['an invalid engine range', { manifest: { engine: 'not semver' } }],
  ['a non-string engine', { manifest: { engine: 1 } }],
  ['an invalid version', { version: 'banana' }],
  ['a missing version', { json: { version: undefined } }],
  ['a non-string runtime', { manifest: { runtime: 1 } }],
  ['an empty runtime', { manifest: { runtime: '' } }],
  ['a runtime outside the package', { manifest: { runtime: '../outside.js' } }],
  [
    'a runtime in a sibling directory with the same prefix',
    { manifest: { runtime: '../pkg-other/runtime.js' } },
  ],
  ['an absolute runtime path', { manifest: { runtime: '/tmp/outside.js' } }],
  ['a non-mapping dependency field', { manifest: { dependsOn: [] } }],
  ['an invalid dependency range', { manifest: { dependsOn: { x: 'banana' } } }],
  ['a non-mapping optional dependency field', { manifest: { optionalDependsOn: 3 } }],
  ['a non-string optional dependency range', { manifest: { optionalDependsOn: { x: 2 } } }],
] as const)('reports HS5202 for %s', async (_label, options) => {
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
it('reports HS5202 for invalid manifest JSON or invalid UTF-8', async () => {
  const { root } = await tempProject()
  await write(root, 'node_modules/json/package.json', '{')
  await write(root, 'node_modules/bytes/package.json', new Uint8Array([0xff]))
  const result = await loadPlugins(root, ['json', 'bytes'])
  expect(result.plugins).toEqual([])
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5202', 'HS5202'])
})
it('collects all manifest field errors before returning without executing the runtime', async () => {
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
it('exposes only id and version for a plugin without a runtime and ignores unknown manifest fields', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { manifest: { future: { anything: true } } })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins[0]?.schemas).toEqual({ id: 'pkg', version: '1.0.0' })
  expect(result.plugins[0]).not.toHaveProperty('definition')
})
it('loads the runtime and collects its schema, keeping callbacks and dropping definitions at runtime', async () => {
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
  expect(result.plugins[0]).not.toHaveProperty('definition')
  expect(result.runtime.commands['pkg.speak']?.run).toBeTypeOf('function')
})
it.each([
  ['an exception during import', 'throw new Error("import failure")', 'HS5203'],
  ['a missing default export', 'export const named = {}', 'HS5204'],
  ['a non-object default export', 'export default null', 'HS5204'],
  ['a missing setup', "export default {id:'pkg'}", 'HS5204'],
  [
    'a mismatched id',
    "export default {id:'other',setup(){throw new Error('must not run')}}",
    'HS5204',
  ],
  [
    'an exception in setup',
    "export default {id:'pkg',setup(){throw new Error('setup failure')}}",
    'HS5204',
  ],
  [
    'a duplicate registration',
    "export default {id:'pkg',setup(api){api.command('x',{});api.command('x',{})}}",
    'HS5204',
  ],
] as const)('reports the plugin loading stage for %s', async (_label, runtime, code) => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { runtime })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.plugins).toEqual([])
  expect(result.diagnostics).toHaveLength(1)
  expect(result.diagnostics[0]).toMatchObject({ code, file: 'node_modules/pkg/package.json' })
})
it('reports an import failure for a missing runtime file', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { manifest: { runtime: './missing.js' } })
  expect((await loadPlugins(root, ['pkg'])).diagnostics.map((d) => d.code)).toEqual(['HS5203'])
})
it('reports HS5204 for async setup and consumes rejected Promises', async () => {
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
it('reports the current version for an incompatible engine and still includes the schema in the environment', async () => {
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
it('reports HS5206 for a missing or failed required dependency and keeps the dependent plugin', async () => {
  const { root } = await tempProject()
  await plugin(root, 'owner', { manifest: { dependsOn: { missing: '^1', broken: '^1' } } })
  await plugin(root, 'broken', { manifest: { engine: 'bad' } })
  const result = await loadPlugins(root, ['owner', 'broken'])
  expect(result.plugins.map((p) => p.id)).toEqual(['owner'])
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5202', 'HS5206', 'HS5206'])
})
it.each(['dependsOn', 'optionalDependsOn'] as const)(
  'reports HS5207 for a %s version mismatch and loads both plugins',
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
it('allows missing optional dependencies and compares prerelease dependency versions against the range', async () => {
  const { root } = await tempProject()
  await plugin(root, 'owner', {
    manifest: { dependsOn: { beta: '^1.0.0' }, optionalDependsOn: { missing: '^1' } },
  })
  await plugin(root, 'beta', { version: '1.1.0-beta.1' })
  const result = await loadPlugins(root, ['owner', 'beta'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins.map((p) => p.id)).toEqual(['beta', 'owner'])
})
it('selects ids in code-unit order at each Kahn step and orders both required and present optional dependencies', async () => {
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
it('reports a closed dependency cycle and places remaining plugins in id order after the sortable plugins', async () => {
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
it('reports self-cycles separately and finds independent cycles', async () => {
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
it('reports HS5209 for a duplicate id, skips the later import and uses the first configured package for dependencies and versions', async () => {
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
    runtime: "throw new Error('must not import')",
  })
  await plugin(root, 'owner', { manifest: { dependsOn: { shared: '^1' } } })
  const result = await loadPlugins(root, ['one', 'owner', 'two'])
  expect(result.diagnostics).toMatchObject([
    { code: 'HS5209', file: 'node_modules/two/package.json' },
  ])
  expect(result.plugins.map((p) => p.package)).toEqual(['one', 'owner'])
  const registry = createRegistry(result.plugins.map((p) => p.schemas))
  expect(registry.problems).toEqual([])
  expect(registry.plugins.get('shared')).toBe('1.0.0')
  expect(registry.commands.has('first')).toBe(true)
  expect(registry.commands.has('second')).toBe(false)
})
it('leaves id syntax validation to the registry without duplicating the diagnostic in the manifest', async () => {
  const { root } = await tempProject()
  await plugin(root, 'pkg', { id: 'std-vn' })
  const result = await loadPlugins(root, ['pkg'])
  expect(result.diagnostics).toEqual([])
  expect(createRegistry(result.plugins.map((p) => p.schemas)).problems.map((p) => p.code)).toEqual([
    'HS2141',
  ])
})

it('preserves the caller-supplied package name source file in missing plugin diagnostics', async () => {
  const { root } = await tempProject()
  const result = await loadPlugins(root, ['missing'], 'node_modules/a-kit/package.json')
  expect(result.diagnostics).toMatchObject([
    { code: 'HS5201', file: 'node_modules/a-kit/package.json' },
  ])
})

it('runs setup once in dependency order and supplies the service even when the consumer is configured first', async () => {
  const { root } = await tempProject()
  await plugin(root, 'consumer', {
    manifest: { dependsOn: { provider: '*' } },
    runtime: `export default { id:'consumer', setup(api) { const service = api.use('value'); api.fn('value', {minArgs:0,call(){return service.get()}}) } }`,
  })
  await plugin(root, 'provider', {
    manifest: { provides: ['value'] },
    runtime: `let count=0; export default {id:'provider',setup(api){ count++; api.provide('value',{get(){return count}}) }}`,
  })
  const result = await loadPlugins(root, ['consumer', 'provider'])
  expect(result.diagnostics).toEqual([])
  expect(result.plugins.map((p) => p.id)).toEqual(['provider', 'consumer'])
  expect(result.runtime.functions.value?.call({} as never)).toBe(1)
})
it.each([
  'throw new Error("import")',
  'export default {id:"dependency",setup(){throw new Error("setup")}}',
])('reports the dependency load failure before HS5206 for %s', async (runtime) => {
  const { root } = await tempProject()
  await plugin(root, 'owner', { manifest: { dependsOn: { dependency: '*' } } })
  await plugin(root, 'dependency', { runtime })
  const result = await loadPlugins(root, ['owner', 'dependency'])
  expect(result.plugins.map((p) => p.id)).toEqual(['owner'])
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    runtime.startsWith('throw') ? 'HS5203' : 'HS5204',
    'HS5206',
  ])
})
it('keeps schemas for plugins in a cycle and reports ordering errors before HS5210 for mutual service use', async () => {
  const { root } = await tempProject()
  for (const [id, dep] of [
    ['a', 'b'],
    ['b', 'a'],
  ] as const) {
    await plugin(root, id, {
      manifest: { provides: [id], dependsOn: { [dep]: '*' } },
      runtime: `export default {id:'${id}',setup(api){api.use('${dep}');api.provide('${id}',{});api.command('command',{})}}`,
    })
  }
  const result = await loadPlugins(root, ['b', 'a'])
  expect(result.plugins.map((p) => p.id)).toEqual(['a', 'b'])
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5208', 'HS5210'])
  expect(createRegistry(result.plugins.map((p) => p.schemas)).commands.has('a.command')).toBe(true)
})
it('reports all service problems as HS5210 in stable order including missing providers and retains the plugin', async () => {
  const { root } = await tempProject()
  await plugin(root, 'a', {
    manifest: { provides: ['s'] },
    runtime: `export default {id:'a',setup(api){api.provide('s',{})}}`,
  })
  await plugin(root, 'b', {
    manifest: { provides: ['s', 'absent'] },
    runtime: `export default {id:'b',setup(api){api.provide('extra',{});api.provide('s',{});api.use('missing');api.use('s');api.useOptional('s')}}`,
  })
  const result = await loadPlugins(root, ['b', 'a'])
  expect(result.plugins.map((p) => p.id)).toEqual(['a', 'b'])
  expect(result.diagnostics).toEqual(
    [
      'service extra is not declared in provides',
      'service s is already provided by a',
      'service missing is unavailable',
      'service s provider a is not a declared dependency',
      'service s provider a is not a declared dependency',
      'declared service s was not provided',
      'declared service absent was not provided',
    ].map((message) => ({
      code: 'HS5210',
      severity: 'error',
      file: 'node_modules/b/package.json',
      message: `Plugin b: ${message}`,
    })),
  )
})
it.each([null, 's', {}, ['s', 's'], ['bad-name'], [1]])(
  'reports HS5202 for invalid manifest provides value %j in case %#',
  async (provides) => {
    const { root } = await tempProject()
    await plugin(root, 'p', {
      manifest: { provides },
      runtime: 'throw new Error("must not import")',
    })
    const result = await loadPlugins(root, ['p'])
    expect(result.plugins).toEqual([])
    expect(result.diagnostics).toMatchObject([{ code: 'HS5202' }])
  },
)
it.each([
  ['run:3', 'run must be a function'],
  ["prompt(){return {kind:'test'}}", 'prompt requires foreground to be true'],
])(
  'includes the reason for invalid registration in the English HS5204 message for %s',
  async (definition, reason) => {
    const { root } = await tempProject()
    await plugin(root, 'p', {
      runtime: `export default {id:'p',setup(api){api.command('c',{${definition}})}}`,
    })
    const result = await loadPlugins(root, ['p'])
    expect(result.diagnostics).toMatchObject([
      {
        code: 'HS5204',
        message: `Plugin p has an invalid definition: invalid command registration c: ${reason}`,
      },
    ])
  },
)
