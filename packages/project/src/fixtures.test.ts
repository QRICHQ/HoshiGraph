import { appendFile, cp, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPluginHost, RUNTIME_VERSION } from '@hoshigraph/core'
import audio from '@hoshigraph/plugin-std-audio'
import stage from '@hoshigraph/plugin-std-stage'
import vn from '@hoshigraph/plugin-std-vn'
import { LineIndex } from '@hoshigraph/script'
import { expect, it } from 'vitest'
// Remaining gameplay stubs still match the compiler reference schemas.
import { sampleCharacters, samplePlugins } from '../../script/src/test-environment'
import { compileProject, loadProject } from './index'
import { tempProject } from './test-support'

const fixtures = fileURLToPath(new URL('./__fixtures__/projects/', import.meta.url))
const docs = fileURLToPath(new URL('../../../docs/syntax-stress-test/', import.meta.url))
const snapshots = fileURLToPath(new URL('../../script/src/__snapshots__/', import.meta.url))
const host = createPluginHost()
const official = [
  host.register(stage, { version: RUNTIME_VERSION, provides: ['stage'] }),
  host.register(vn, { version: RUNTIME_VERSION, optionalDependsOn: ['stage'] }),
  host.register(audio, { version: RUNTIME_VERSION }),
].map((result) => {
  if (!result.ok) throw new Error('Official plugin registration failed')
  return result.schemas
})
const samples = ['01-galgame', '02-trial', '03-escape-room', '04-impostor']
for (const sample of samples) {
  it(`matches ${sample} scripts byte for byte with the docs, loads matching characters and plugins and keeps diagnostics, IR and locks as expected`, async () => {
    const root = path.join(fixtures, sample)
    const scriptNames = (await readdir(path.join(docs, sample)))
      .filter((name) => name.endsWith('.hoshi'))
      .sort()
    expect(
      (await readdir(path.join(root, 'scripts'))).filter((name) => name.endsWith('.hoshi')).sort(),
    ).toEqual(scriptNames)
    for (const file of scriptNames)
      expect(await readFile(path.join(root, 'scripts', file))).toEqual(
        await readFile(path.join(docs, sample, file)),
      )
    const loaded = await loadProject(root)
    expect(loaded.diagnostics).toEqual([])
    expect(loaded.project).toBeDefined()
    if (!loaded.project) throw new Error('fixture did not load')
    for (const plugin of loaded.project.plugins)
      expect(plugin.schemas).toEqual(
        [...official, ...samplePlugins].find((schema) => schema.id === plugin.id),
      )
    for (const [name, character] of Object.entries(loaded.project.characters))
      expect({
        groups: character.groups,
        ...(character.motions === undefined ? {} : { motions: character.motions }),
      }).toEqual(sampleCharacters[name])
    const result = await compileProject(loaded.project)
    if (!result.compile) throw new Error('source read failed')
    expect(result.diagnostics).toEqual([])
    expect(result.compile.diagnostics.filter((d) => d.severity !== 'info')).toEqual([])
    const infos = await Promise.all(
      result.compile.diagnostics.map(async (d) => ({
        code: d.code,
        file: d.file,
        line:
          new LineIndex(await readFile(path.join(root, d.file), 'utf8')).positionAt(d.range.start)
            .line + 1,
      })),
    )
    expect(infos).toEqual(
      sample === '04-impostor'
        ? [
            { code: 'HS2302', file: 'scripts/main.hoshi', line: 18 },
            { code: 'HS2302', file: 'scripts/main.hoshi', line: 49 },
          ]
        : [],
    )
    expect(result.compile.problems).toEqual([])
    const expected = JSON.parse(await readFile(path.join(snapshots, `${sample}.ir.json`), 'utf8'))
    expected.files = expected.files.map(
      (file: string) => `scripts/${file.slice(sample.length + 1)}`,
    )
    for (const schema of official)
      if (Object.hasOwn(expected.plugins, schema.id)) expected.plugins[schema.id] = schema.version
    expect(result.compile.program).toEqual(expected)
    expect(result.compile.locks).toEqual([])
  })
}
it('loads all three official plugins and all six gameplay stubs through real projects', async () => {
  const ids = new Set<string>()
  for (const sample of samples)
    for (const plugin of (await loadProject(path.join(fixtures, sample))).project?.plugins ?? [])
      ids.add(plugin.id)
  expect([...ids].sort()).toEqual(samplePlugins.map((plugin) => plugin.id).sort())
})
it('reports exactly one HS5006 when the trial project declares no entry', async () => {
  const { root } = await tempProject()
  await cp(path.join(fixtures, '02-trial'), root, { recursive: true })
  await symlink(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  )
  const config = path.join(root, 'hoshi.config.ts')
  await writeFile(
    config,
    (await readFile(config, 'utf8')).replace(/\s*entry: \{ label: 'trial_start' \},/, ''),
  )
  const loaded = await loadProject(root)
  expect(loaded.diagnostics).toEqual([])
  if (!loaded.project) throw new Error('fixture did not load')
  const result = await compileProject(loaded.project)
  if (!result.compile) throw new Error('source read failed')
  expect(result.compile.diagnostics).toEqual([])
  expect(result.compile.problems).toEqual([])
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS5006'])
})
it('warns with HS5007 when gallery.endings names an ending absent from the script', async () => {
  const { root } = await tempProject()
  await cp(path.join(fixtures, '01-galgame'), root, { recursive: true })
  await symlink(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  )
  const config = path.join(root, 'hoshi.config.ts')
  await writeFile(
    config,
    (await readFile(config, 'utf8')).replace(
      "title: '放学后的雨',",
      "title: '放学后的雨',\n  gallery: { endings: { secret: '秘密' } },",
    ),
  )
  const loaded = await loadProject(root)
  expect(loaded.diagnostics).toEqual([])
  if (!loaded.project) throw new Error('fixture did not load')
  const result = await compileProject(loaded.project)
  expect(result.diagnostics).toEqual([
    expect.objectContaining({ code: 'HS5007', severity: 'warning', file: 'hoshi.config.ts' }),
  ])
})
it('copies visitor data byte for byte without evaluating it in the loader', async () => {
  expect(await readFile(path.join(fixtures, '04-impostor/data/visitors.yaml'))).toEqual(
    await readFile(path.join(docs, '04-impostor/visitors.yaml')),
  )
})

it('omits compilation results and lock deletion updates when the visitor script is broken', async () => {
  const { root } = await tempProject()
  await cp(path.join(fixtures, '04-impostor'), root, { recursive: true })
  await symlink(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  )
  const lockPath = path.join(root, 'scripts/visitors.hoshi.lock')
  const originalLock = await readFile(lockPath)
  await appendFile(path.join(root, 'scripts/visitors.hoshi'), new Uint8Array([0xff]))
  const loaded = await loadProject(root)
  expect(loaded.diagnostics).toEqual([])
  if (!loaded.project) throw new Error('fixture did not load')
  const result = await compileProject(loaded.project)
  expect(result.diagnostics).toMatchObject([{ code: 'HS5101', file: 'scripts/visitors.hoshi' }])
  expect(result).not.toHaveProperty('compile')
  expect(await readFile(lockPath)).toEqual(originalLock)
})
