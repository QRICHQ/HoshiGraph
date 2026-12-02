import { readdir, symlink, unlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { hoshi, json, project, read, write } from './test-support'

it('creates each shipped template from a subdirectory and checks their script registrations', async () => {
  const root = await project({
    'scripts/main.hoshi': '# start\n@演出.hello text="hi"\n{mark}Hello{/mark}\n@end\n',
  })
  const sdk = fileURLToPath(new URL('../../plugin-sdk/', import.meta.url))
  await symlink(sdk, path.join(root, 'node_modules/@hoshigraph/plugin-sdk'))
  await symlink(path.join(sdk, 'node_modules/react'), path.join(root, 'node_modules/react'))
  await symlink(
    fileURLToPath(new URL('../../ui-kit/', import.meta.url)),
    path.join(root, 'node_modules/@hoshigraph/ui-kit'),
  )
  for (const [name, options] of [
    ['演出', []],
    ['markup', ['--template', 'tag']],
    ['textbox', ['--template', 'slot']],
  ] as const) {
    const result = await hoshi(path.join(root, 'scripts'), ['plugin', 'new', name, ...options])
    expect(result.code, result.stderr).toBe(0)
  }
  expect((await readdir(path.join(root, 'plugins'))).sort()).toEqual([
    'markup.ts',
    'textbox.tsx',
    '演出.ts',
  ])
  const checked = await hoshi(root, ['check', '--json'])
  expect(checked.code, checked.stdout + checked.stderr).toBe(0)
  const docs = await hoshi(root, ['docs', '演出.hello', '--json'])
  expect(json(docs)).toMatchObject({ ok: true, command: { plugin: '演出' } })
})

it.each(['ts', 'tsx'])(
  'refuses both templates when a .%s file already owns the id',
  async (ext) => {
    const root = await project({})
    const file = `plugins/used.${ext}`
    await write(root, file, 'original')
    for (const template of ['command', 'slot']) {
      const result = await hoshi(root, ['plugin', 'new', 'used', '--template', template])
      expect(result.code).toBe(2)
      expect(result.stderr).toContain(file)
    }
    expect(await read(root, file)).toBe('original')
    expect(await readdir(path.join(root, 'plugins'))).toEqual([`used.${ext}`])
  },
)

it.each(['bad-name', 'core', '../outside', '9', 'bad\n'])(
  'rejects invalid plugin id %j',
  async (id) => {
    const result = await hoshi(await project({}), ['plugin', 'new', id])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('Invalid plugin id')
  },
)

it('rejects an unknown template and reports HS5001 outside a project', async () => {
  const root = await project({})
  const bad = await hoshi(root, ['plugin', 'new', 'x', '--template', 'screen'])
  expect(bad.code).toBe(2)
  expect(bad.stderr).toContain('--template')
  await unlink(path.join(root, 'hoshi.config.ts'))
  const outside = await hoshi(root, ['plugin', 'new', 'x'])
  expect(outside.code).toBe(1)
  expect(outside.stdout).toContain('HS5001')
})

it('names missing component dependencies after creating a slot plugin', async () => {
  const root = await project({})
  const result = await hoshi(root, ['plugin', 'new', 'box', '--template', 'slot'])
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Install @hoshigraph/ui-kit and react')
})
