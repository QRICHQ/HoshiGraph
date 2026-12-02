import { expect, it } from 'vitest'
import { loadCharacters } from './characters'
import { tempProject, write } from './test-support'

async function character(text: string, name = 'hina') {
  const { root } = await tempProject()
  const file = `characters/${name}.yaml`
  await write(root, file, text)
  return loadCharacters(root, [file])
}
it('preserves character display names, projects group and motion names and ignores description fields', async () => {
  expect(
    await character(
      'name: 日菜\ncolor: red\nsprite:\n  type: layered\n  groups:\n    face: [smile, shy]\n    empty: []\nmotions:\n  peek: preset:peek_from_side\nunknown: true\n',
    ),
  ).toEqual({
    characters: {
      hina: {
        name: '日菜',
        groups: { face: ['smile', 'shy'], empty: [] },
        motions: ['peek'],
        definition: {
          name: '日菜',
          color: 'red',
          sprite: { type: 'layered', groups: { face: ['smile', 'shy'], empty: [] } },
          motions: { peek: 'preset:peek_from_side' },
        },
      },
    },
    diagnostics: [],
  })
})
it('omits motions when absent and treats yes as a string under YAML 1.2', async () => {
  expect(await character('name: yes\nsprite: {}')).toEqual({
    characters: {
      hina: { name: 'yes', groups: {}, definition: { name: 'yes', sprite: { type: 'layered' } } },
    },
    diagnostics: [],
  })
})
it('accepts Unicode identifiers as character names', async () => {
  expect((await character('{}', '日菜')).characters).toEqual({
    日菜: { groups: {}, definition: {} },
  })
})
it('skips characters with invalid filenames', async () => {
  const result = await character('{}', 'not-valid')
  expect(result.characters).toEqual({})
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5106'])
})
it.each(['name: [', 'name: a\nname: b', '- item', 'null'])(
  'locates YAML syntax errors, duplicate keys and non-mapping values for %s',
  async (text) => {
    const result = await character(text)
    expect(result.characters).toEqual({})
    expect(result.diagnostics.length).toBeGreaterThan(0)
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic.code).toBe('HS5104')
      expect(diagnostic.range).toBeDefined()
      expect(diagnostic.range?.start).toBeGreaterThanOrEqual(0)
      expect(diagnostic.range?.end).toBeLessThanOrEqual(text.length)
    }
    if (text.includes('name: b'))
      expect(result.diagnostics[0]?.range?.start).toBe(text.lastIndexOf('name'))
  },
)
it.each([
  ['color: 42', '42'],
  ['side_image: []', '[]'],
  ['sprite: {type: false}', 'false'],
  ['sprite: {root: 42}', '42'],
  ['motions: {peek: []}', '[]'],
  ['idle: false', 'false'],
  ['idle: [42]', '42'],
  ['name: 123', '123'],
  ['name: ""', '""'],
  ['sprite: 12', '12'],
  ['sprite: {groups: 12}', '12'],
  ['sprite: {groups: {face: 12}}', '12'],
  ['sprite: {groups: {bad-name: []}}', 'bad-name'],
  ['sprite: {groups: {face: [12]}}', '12'],
  ['sprite: {groups: {face: [bad-name]}}', 'bad-name'],
  ['motions: 12', '12'],
  ['motions: {bad-name: null}', 'bad-name'],
])('points field errors at the offending node for %s', async (body, offending) => {
  const text = `# 😀 保留 UTF-16 偏移\n${body}\n`
  const result = await character(text)
  expect(result.characters).toEqual({})
  expect(result.diagnostics).toHaveLength(1)
  const diagnostic = result.diagnostics[0]
  expect(diagnostic?.code).toBe('HS5105')
  expect(diagnostic?.range).toEqual({
    start: text.indexOf(offending),
    end: text.indexOf(offending) + offending.length,
  })
})
it('retains the full render definition independently of logic groups and motion names', async () => {
  const result = await character(
    'name: Hina\ncolor: "#ffccaa"\nside_image: hina/side\nsprite:\n  type: single\n  root: hina/main\n  groups: {face: [smile]}\nmotions: {peek: "preset:peek"}\nidle: [peek]\n',
  )
  expect(result.diagnostics).toEqual([])
  expect(result.characters.hina?.definition).toEqual({
    name: 'Hina',
    color: '#ffccaa',
    side_image: 'hina/side',
    sprite: { type: 'single', root: 'hina/main', groups: { face: ['smile'] } },
    motions: { peek: 'preset:peek' },
    idle: ['peek'],
  })
  expect(result.characters.hina?.groups).toEqual({ face: ['smile'] })
  expect(result.characters.hina?.motions).toEqual(['peek'])
})
it('reports both groups and the second attribute range for an attribute duplicated across groups', async () => {
  const text = 'sprite:\n  groups:\n    face: [smile]\n    extra: [smile]\n'
  const result = await character(text)
  expect(result.characters).toEqual({})
  expect(result.diagnostics).toMatchObject([
    {
      code: 'HS5107',
      message: 'Attribute smile appears in groups face and extra',
      range: { start: text.lastIndexOf('smile'), end: text.lastIndexOf('smile') + 5 },
    },
  ])
})
it('isolates errors by character and reports every field error in the same file', async () => {
  const { root } = await tempProject()
  await write(root, 'characters/bad.yaml', 'name: 3\nmotions: false')
  await write(root, 'characters/good.yaml', '{}')
  const result = await loadCharacters(root, ['characters/bad.yaml', 'characters/good.yaml'])
  expect(result.characters).toEqual({ good: { groups: {}, definition: {} } })
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5105', 'HS5105'])
})

it('preserves special character and group names as data properties without changing the prototype', async () => {
  const result = await character('sprite:\n  groups:\n    __proto__: [smile]\n', '__proto__')
  expect(result.diagnostics).toEqual([])
  expect(Object.getPrototypeOf(result.characters)).toBe(Object.prototype)
  expect(Object.keys(result.characters)).toEqual(['__proto__'])
  const groups = Object.values(result.characters)[0]?.groups
  expect(Object.getPrototypeOf(groups)).toBe(Object.prototype)
  expect(Object.keys(groups ?? {})).toEqual(['__proto__'])
  expect(Object.values(groups ?? {})).toEqual([['smile']])
})
