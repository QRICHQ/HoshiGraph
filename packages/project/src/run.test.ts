import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalJson } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { program } from '../../core/src/vm/test-support'
import { compileProject, loadProject } from './project'
import { runtimeOptions } from './run'
import { plugin, tempProject, write } from './test-support'

async function project(config = '{}') {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', `export default ${config}`)
  const result = await loadProject(root)
  expect(result.diagnostics).toEqual([])
  if (!result.project) throw new Error('project not loaded')
  return result.project
}
it.each([
  ['{}', undefined],
  ['{id:"game"}', { id: 'game', version: '0.0.0' }],
  ['{id:"game",version:"1.2.3"}', { id: 'game', version: '1.2.3' }],
  ['{version:"1.2.3"}', undefined],
] as const)(
  'derives game identity from config and omits it when id is missing for %s',
  async (config, game) => {
    const loaded = await project(config)
    const ir = program([])
    const result = await runtimeOptions(loaded, ir)
    expect(result.diagnostics).toEqual([])
    expect(result.options?.game).toEqual(game)
    if (!game) expect(result.options).not.toHaveProperty('game')
    expect(result.options?.program).toBe(ir)
    expect(result.options?.commands).toBe(loaded.runtime.commands)
  },
)
it('hashes IR deterministically, includes schema-only plugin versions and passes through the migration function', async () => {
  const { root } = await tempProject()
  await plugin(root, 'schemas', { version: '2.0.0' })
  await plugin(root, 'runtime', { runtime: `export default {id:'runtime',setup(){}}` })
  await write(
    root,
    'hoshi.config.ts',
    `export default {id:'game',plugins:['schemas','runtime'],migrate(save){return save}}`,
  )
  const loaded = (await loadProject(root)).project
  if (!loaded) throw new Error('project not loaded')
  const ir = program([])
  const first = await runtimeOptions(loaded, ir)
  const second = await runtimeOptions(loaded, JSON.parse(JSON.stringify(ir)))
  expect(first.options?.content).toEqual(second.options?.content)
  expect(first.options?.content).toEqual({
    ir: createHash('sha256').update(JSON.stringify(ir)).digest('hex'),
    data: createHash('sha256').update('{}').digest('hex'),
    characters: createHash('sha256').update('{}').digest('hex'),
    plugins: { runtime: '1.0.0', schemas: '2.0.0' },
  })
  expect(loaded.runtime.plugins).toEqual({ runtime: '1.0.0' })
  expect(first.options?.migrate).toBe(loaded.config.migrate)
  ir.state.changed = true
  expect((await runtimeOptions(loaded, ir)).options?.content?.ir).not.toBe(
    first.options?.content?.ir,
  )
})
it('reads YAML data in declaration order, handles special mapping keys safely and permits shared plain data through aliases', async () => {
  const loaded = await project()
  await write(
    loaded.location.root,
    'data/z.yaml',
    'base: &base [true, null, 1, text]\ncopy: *base\n__proto__: {safe: true}\ndate: 2026-01-01\n',
  )
  await write(loaded.location.root, 'data/nested/a.yaml', '42')
  const ir = { ...program([]), data: { z: 'z.yaml', a: 'nested/a.yaml' } }
  const result = await runtimeOptions(loaded, ir)
  expect(result.diagnostics).toEqual([])
  expect(Object.keys(result.options?.data ?? {})).toEqual(['z', 'a'])
  expect(result.options?.data?.z).toEqual(
    JSON.parse(
      '{"base":[true,null,1,"text"],"copy":[true,null,1,"text"],"__proto__":{"safe":true},"date":"2026-01-01"}',
    ),
  )
  expect(result.options?.data?.a).toBe(42)
})
it.each([
  [undefined, 'HS5101'],
  [new Uint8Array([0xff]), 'HS5101'],
  ['a: [', 'HS5104'],
  ['a: 1\na: 2', 'HS5104'],
  ['a: *missing', 'HS5104'],
  ['a: .inf', 'HS5108'],
  ['a: .nan', 'HS5108'],
  ['a: !!timestamp 2026-01-01', 'HS5108'],
  ['a: !!binary SGk=', 'HS5108'],
  ['? [a, b]\n: value', 'HS5108'],
  ['true: value', 'HS5108'],
  ['null: value', 'HS5108'],
  ['.inf: value', 'HS5108'],
  ['a: &a [*a]', 'HS5108'],
  ['a: !!set {b: null}', 'HS5108'],
  ['a: !!omap [{b: 1}]', 'HS5108'],
] as const)('reports data errors without returning options for %s with %s', async (text, code) => {
  const loaded = await project()
  if (text !== undefined) await write(loaded.location.root, 'data/bad.yaml', text)
  const result = await runtimeOptions(loaded, { ...program([]), data: { bad: 'bad.yaml' } })
  expect(result).not.toHaveProperty('options')
  expect(result.diagnostics).toMatchObject([{ code, file: 'data/bad.yaml' }])
  if (code === 'HS5108') expect(result.diagnostics[0]?.message).toContain('at /')
})
it('reports HS5108 for duplicate mapping keys after alias resolution', async () => {
  const loaded = await project()
  await write(loaded.location.root, 'data/alias.yaml', '? &key a\n: 1\n? *key\n: 2\n')
  const result = await runtimeOptions(loaded, { ...program([]), data: { alias: 'alias.yaml' } })
  expect(result.diagnostics).toMatchObject([
    { code: 'HS5108', message: 'Data value at /a is not representable as JSON' },
  ])
  expect(result.options).toBeUndefined()
})
it('collects data file diagnostics in declaration order with JSON pointer paths', async () => {
  const loaded = await project()
  await write(loaded.location.root, 'data/first.yaml', '"a/b":\n  "~x": [.inf]')
  const result = await runtimeOptions(loaded, {
    ...program([]),
    data: { first: 'first.yaml', next: 'missing.yaml' },
  })
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5108', 'HS5101'])
  expect(result.diagnostics[0]?.message).toContain('/a~1b/~0x/0')
})
it('loads all fixture 04 visitor data and converts numeric mapping keys to strings', async () => {
  const loaded = await loadProject(
    fileURLToPath(new URL('./__fixtures__/projects/04-impostor', import.meta.url)),
  )
  expect(loaded.diagnostics).toEqual([])
  if (!loaded.project) throw new Error('fixture not loaded')
  const compiled = await compileProject(loaded.project)
  if (!compiled.compile?.program) throw new Error('fixture did not compile')
  const result = await runtimeOptions(loaded.project, compiled.compile.program)
  expect(result.diagnostics).toEqual([])
  expect(result.options?.data?.visitors).toHaveProperty('nights.1.0.id', 'tanaka')
  expect(result.options?.data?.visitors).toHaveProperty('residents.302', '田中')
})
it('reads @data from a temporary project through compilation and runtime preparation', async () => {
  const loaded = await project()
  await write(
    loaded.location.root,
    'scripts/main.hoshi',
    '@data visitors from "visitors.yaml"\n# start\n@end',
  )
  await write(loaded.location.root, 'data/visitors.yaml', 'nights: {"1": [tanaka]}')
  const reloaded = (await loadProject(loaded.location.root)).project
  if (!reloaded) throw new Error('project not loaded')
  const compiled = await compileProject(reloaded)
  if (!compiled.compile?.program) throw new Error(JSON.stringify(compiled.compile?.diagnostics))
  const result = await runtimeOptions(reloaded, compiled.compile.program)
  expect(result.diagnostics).toEqual([])
  expect(result.options?.data).toEqual({ visitors: { nights: { '1': ['tanaka'] } } })
})

it('stringifies finite numeric mapping keys like the evaluator including negative zero and exponential notation', async () => {
  const loaded = await project()
  await write(
    loaded.location.root,
    'data/numbers.yaml',
    '1: integer\n-0: zero\n1.5: fraction\n1e21: large\n1e-7: small\n',
  )
  const result = await runtimeOptions(loaded, { ...program([]), data: { numbers: 'numbers.yaml' } })
  expect(result.diagnostics).toEqual([])
  expect(result.options?.data?.numbers).toEqual({
    '1': 'integer',
    '0': 'zero',
    '1.5': 'fraction',
    '1e+21': 'large',
    '1e-7': 'small',
  })
})
it.each(['1: first\n"1": second', '"1": first\n1: second', '-0: first\n"0": second'])(
  'reports HS5108 without returning options when keys collide after string conversion for %s',
  async (text) => {
    const loaded = await project()
    await write(loaded.location.root, 'data/collision.yaml', text)
    const result = await runtimeOptions(loaded, {
      ...program([]),
      data: { collision: 'collision.yaml' },
    })
    expect(result.diagnostics).toMatchObject([{ code: 'HS5108', file: 'data/collision.yaml' }])
    expect(result.options).toBeUndefined()
  },
)

it('hashes fixture 04 data consistently, changes the hash for edited tables and hashes an empty object when no tables exist', async () => {
  const loaded = await loadProject(
    fileURLToPath(new URL('./__fixtures__/projects/04-impostor', import.meta.url)),
  )
  if (!loaded.project) throw new Error('fixture not loaded')
  const compiled = await compileProject(loaded.project),
    ir = compiled.compile?.program
  if (!ir) throw new Error('not compiled')
  const first = await runtimeOptions(loaded.project, ir),
    second = await runtimeOptions(loaded.project, ir)
  if (!first.options?.data) throw new Error('missing data')
  expect(first.options.content?.data).toBe(
    createHash('sha256').update(canonicalJson(first.options.data)).digest('hex'),
  )
  expect(second.options?.content?.data).toBe(first.options?.content?.data)
  const { root } = await tempProject()
  for (const relative of Object.values(ir.data)) {
    const text = await readFile(path.join(loaded.project.location.root, 'data', relative), 'utf8')
    await write(root, path.join('data', relative), `${text}\nhash_probe: true\n`)
  }
  const changed = await runtimeOptions(
    { ...loaded.project, location: { ...loaded.project.location, root } },
    ir,
  )
  expect(changed.diagnostics).toEqual([])
  expect(changed.options?.content?.data).not.toBe(first.options?.content?.data)
  expect(changed.options?.content?.ir).toBe(first.options?.content?.ir)
  const empty = await runtimeOptions(loaded.project, { ...ir, data: {} })
  expect(empty.options?.content?.data).toBe(createHash('sha256').update('{}').digest('hex'))
})

it('runtime characters retain names and groups, exclude motions, and affect the content hash', async () => {
  const loaded = await project()
  loaded.characters = {
    hina: {
      name: 'Hina',
      groups: { face: ['smile'] },
      motions: ['jump'],
      definition: { color: 'red', sprite: { type: 'layered', root: 'hina' } },
    },
  }
  const first = await runtimeOptions(loaded, program([]))
  const table = { hina: { name: 'Hina', groups: { face: ['smile'] } } }
  expect(first.options?.characters).toEqual(table)
  expect(first.options?.content?.characters).toBe(
    createHash('sha256').update(canonicalJson(table)).digest('hex'),
  )
  const hina = loaded.characters.hina
  if (!hina) throw new Error('missing character')
  hina.name = 'New name'
  const renamed = await runtimeOptions(loaded, program([]))
  expect(renamed.options?.content?.characters).not.toBe(first.options?.content?.characters)
  hina.groups = { expression: ['smile'] }
  const regrouped = await runtimeOptions(loaded, program([]))
  expect(regrouped.options?.content?.characters).not.toBe(renamed.options?.content?.characters)
  hina.definition = {
    color: 'blue',
    side_image: 'face',
    sprite: { type: 'single' },
    motions: { wave: 'preset:wave' },
    idle: ['wave'],
  }
  hina.motions = ['wave']
  expect((await runtimeOptions(loaded, program([]))).options?.content?.characters).toBe(
    regrouped.options?.content?.characters,
  )
})

it('hashes root-relative runtime sources and resolved package versions, excluding type-only modules', async () => {
  const { root } = await tempProject()
  const entry =
    "import type { Score } from '../types.ts'; import { score } from '../lib/helper.ts'; export function total(): Score { return score() }"
  const helper = "import 'game/score'; export { score } from './score.ts'"
  const score = "import { n } from 'score-pkg/sub'; export const score = () => n"
  const pkg = (version: string) =>
    JSON.stringify({ name: 'score-pkg', version, type: 'module', exports: { './sub': './sub.js' } })
  const dep = 'node_modules/score-pkg/package.json'
  await write(root, 'hoshi.config.ts', 'export default {}')
  await write(
    root,
    'package.json',
    JSON.stringify({ name: 'game', type: 'module', exports: { './score': './lib/score.ts' } }),
  )
  await write(root, 'logic/game.ts', entry)
  await write(root, 'types.ts', 'export type Score = number')
  await write(root, 'lib/helper.ts', helper)
  await write(root, 'lib/score.ts', score)
  await write(root, dep, pkg('1.0.0'))
  await write(root, 'node_modules/score-pkg/sub.js', "export { n } from 'base-pkg'")
  await write(
    root,
    'node_modules/base-pkg/package.json',
    JSON.stringify({ name: 'base-pkg', version: '2', type: 'module', exports: './index.js' }),
  )
  await write(root, 'node_modules/base-pkg/index.js', 'export const n = 2')
  const loaded = (await loadProject(root)).project
  if (!loaded) throw new Error('project not loaded')
  const digest = async () => (await runtimeOptions(loaded, program([]))).options?.content?.logic
  const hash = (source: string) => createHash('sha256').update(source).digest('hex')
  const first = hash(
    canonicalJson({
      modules: [
        ['lib/helper.ts', hash(helper)],
        ['lib/score.ts', hash(score)],
        ['logic/game.ts', hash(entry)],
      ],
      packages: [
        ['base-pkg', '2'],
        ['score-pkg', '1.0.0'],
      ],
    }),
  )
  expect(await digest()).toBe(first)
  await write(root, 'types.ts', 'export type Score = 2')
  expect(await digest()).toBe(first)
  for (const [file, source] of [
    ['logic/game.ts', entry],
    ['lib/score.ts', score],
  ] as const) {
    await write(root, file, `${source}\n`)
    expect(await digest()).not.toBe(first)
    await write(root, file, source)
  }
  await write(root, dep, pkg('1.0.1'))
  expect(await digest()).not.toBe(first)
})
