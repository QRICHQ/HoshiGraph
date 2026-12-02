import { expect, it } from 'vitest'
import { loadConfig } from './config'
import { loadProject } from './project'
import { tempProject, write } from './test-support'

async function config(source: string) {
  const location = await tempProject()
  await write(location.root, 'hoshi.config.ts', source)
  return { location, result: await loadConfig(location) }
}
it('fills all defaults for a minimal config', async () => {
  expect((await config('export default {}')).result).toEqual({
    config: { entry: 'start', plugins: [], aliases: {}, lint: {} },
    diagnostics: [],
  })
})
it('converts entry and lint settings and preserves fields in a complete config', async () => {
  const { result } = await config(
    `export default { id: 'game', title: '游戏', version: 'release-one', entry: {label:'intro'}, plugins: ['@scope/a', 'b'], aliases: { short:'a.long' }, lint: {HS4101:'off',HS4102:'error',HS4103:'info',HS4104:'warning'} }`,
  )
  expect(result.diagnostics).toEqual([])
  expect(result.config).toEqual({
    id: 'game',
    title: '游戏',
    version: 'release-one',
    entry: 'intro',
    plugins: ['@scope/a', 'b'],
    aliases: { short: 'a.long' },
    lint: { severity: { HS4101: 'off', HS4102: 'error', HS4103: 'info', HS4104: 'warning' } },
  })
})
it.each([
  ['id', '3'],
  ['id', "''"],
  ['title', 'false'],
  ['title', "''"],
  ['version', '[]'],
  ['version', "''"],
  ['entry', "'start'"],
  ['entry', '{}'],
  ['entry', "{label:''}"],
  ['entry', '{label:12}'],
  ['plugins', "'a'"],
  ['plugins', '[3]'],
  ['plugins', "['a', 'a']"],
  ['plugins', "['./local']"],
  ['plugins', "['../local']"],
  ['plugins', "['/local']"],
  ['plugins', "['C:\\\\local']"],
  ['plugins', "['a@1']"],
  ['aliases', '[]'],
  ['aliases', '{ short: 3 }'],
  ['lint', "'off'"],
  ['lint', "{HS9999:'off'}"],
  ['lint', "{HS4101:'fatal'}"],
])('returns no config for invalid field %s = %s', async (field, value) => {
  const { result } = await config(`export default { ${field}: ${value} }`)
  expect(result.config).toBeUndefined()
  expect(result.diagnostics).toHaveLength(1)
  expect(result.diagnostics[0]).toMatchObject({
    code: 'HS5004',
    severity: 'error',
    file: 'hoshi.config.ts',
  })
})
it('reports all field errors together with indices and dotted segments in paths', async () => {
  const { result } = await config(
    `export default {id:1,title:2,version:3,entry:{label:4},plugins:['ok','ok','./bad'],aliases:{a:5},lint:{HS9999:'off',HS4101:0}}`,
  )
  expect(result.config).toBeUndefined()
  expect(result.diagnostics).toHaveLength(9)
  for (const field of [
    'id',
    'title',
    'version',
    'entry.label',
    'plugins[1]',
    'plugins[2]',
    'aliases.a',
    'lint.HS9999',
    'lint.HS4101',
  ])
    expect(result.diagnostics.some((d) => d.message.includes(`field ${field}:`))).toBe(true)
})
it('warns only for an unknown top-level field', async () => {
  const { result } = await config('export default { future: true }')
  expect(result.config).toBeDefined()
  expect(result.diagnostics).toMatchObject([{ code: 'HS5005', severity: 'warning' }])
})
it.each([
  'export const named = {}',
  'export default null',
  'export default []',
  'export default 1',
  'export default () => ({})',
  'export default Promise.resolve({})',
])('requires the default export itself to be an object for %s', async (source) => {
  const { result } = await config(source)
  expect(result.config).toBeUndefined()
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5003'])
})
it('keeps only the first line of an execution error and strips the absolute project path', async () => {
  const location = await tempProject()
  await write(
    location.root,
    'hoshi.config.ts',
    `throw new Error(${JSON.stringify(`${location.root}/broken.ts: bad\nsecond line`)}); export default {}`,
  )
  const result = await loadConfig(location)
  expect(result.diagnostics).toMatchObject([
    { code: 'HS5002', message: 'hoshi.config.ts failed to load: ./broken.ts: bad' },
  ])
})
it('reports HS5002 for a missing relative import without leaking temporary paths', async () => {
  const { result, location } = await config(`import './t'; export default {}`)
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5002'])
  expect(result.diagnostics[0]?.message).not.toContain(location.root)
  expect(result.diagnostics[0]?.message).toContain('./t')
  expect(result.diagnostics[0]?.message).toContain('./hoshi.config.ts')
})
it.each([
  'export default {plugins:["not-installed"],title:3}',
  'export default null',
  'throw new Error("broken")',
])(
  'discovers files after a config failure without loading characters or plugins for %s',
  async (source) => {
    const location = await tempProject()
    await write(location.root, 'hoshi.config.ts', source)
    await write(location.root, 'outside.hoshi', '# start')
    await write(location.root, 'characters/broken.yaml', '[')
    const result = await loadProject(location.root)
    expect(result.project).toBeUndefined()
    expect(result.diagnostics.some((d) => d.code === 'HS5102')).toBe(true)
    expect(result.diagnostics.some((d) => d.code.startsWith('HS52') || d.code === 'HS5104')).toBe(
      false,
    )
  },
)

it('validates screens/gallery and materializes splash defaults', async () => {
  const { result } = await config(
    `export default { screens: { splash: [{ src: 'logo' }, { src: 'intro', duration: 0, skippable: false }], title: { background: '#112233', music: 'music/title' } }, gallery: { cg: ['cg/one'], music: [{ asset: 'music/theme', title: 'Theme' }], endings: { good: 'Promise' } } }`,
  )
  expect(result.diagnostics).toEqual([])
  expect(result.config?.screens).toEqual({
    splash: [
      { src: 'logo', duration: 3000, skippable: true },
      { src: 'intro', duration: 0, skippable: false },
    ],
    title: { background: '#112233', music: 'music/title' },
  })
  expect(result.config?.gallery).toEqual({
    cg: ['cg/one'],
    music: [{ asset: 'music/theme', title: 'Theme' }],
    endings: { good: 'Promise' },
  })
  expect(
    (await config('export default { screens: { splash: false, title: false } }')).result.config
      ?.screens,
  ).toEqual({ splash: false, title: false })
})
it.each([
  ['screens', 'false'],
  ['screens', '{ splash: true }'],
  ['screens', '{ splash: [null] }'],
  ['screens', "{ splash: [{src: 'logo.png'}] }"],
  ['screens', "{ splash: [{src: 'logo', duration: -1}] }"],
  ['screens', "{ splash: [{src: 'logo', duration: Infinity}] }"],
  ['screens', "{ splash: [{src: 'logo', skippable: 1}] }"],
  ['screens', '{ title: [] }'],
  ['screens', "{ title: { background: '/absolute' } }"],
  ['screens', "{ title: { music: '../escape' } }"],
  ['gallery', '[]'],
  ['gallery', '{ cg: false }'],
  ['gallery', '{ cg: [3] }'],
  ['gallery', "{ cg: ['https://example.org/picture'] }"],
  ['gallery', '{ music: {} }'],
  ['gallery', '{ music: [false] }'],
  ['gallery', "{ music: [{asset:'theme', title: ''}] }"],
  ['gallery', "{ music: [{asset:'theme.ogg', title: 'Theme'}] }"],
  ['gallery', '{ endings: [] }'],
  ['gallery', "{ endings: { good: '' } }"],
])('rejects invalid M2 configuration %s=%s with HS5004', async (field, value) => {
  const { result } = await config(`export default { ${field}: ${value} }`)
  expect(result.config).toBeUndefined()
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'HS5004' }))
})
