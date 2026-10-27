import { chmod, mkdir, symlink } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { discoverFiles } from './discover'
import { compileProject, loadProject } from './project'
import { tempProject, write } from './test-support'

it('递归按 POSIX 码元序发现剧本与孤儿锁，只收集第一层角色', async () => {
  const { root } = await tempProject()
  const names = [
    'scripts/z.hoshi',
    'scripts/a/中.hoshi',
    'scripts/a/A.hoshi',
    'scripts/a/0.hoshi',
    'scripts/a.hoshi.lock',
    'scripts/z.hoshi.lock',
    'scripts/ignored.HOSHI',
    'scripts/ignored.txt',
    'characters/hina.yaml',
    'characters/deep/rin.yaml',
    'characters/rin.yml',
    'scripts/.dot/secret.hoshi',
    'scripts/a/.dot.hoshi',
    'scripts/node_modules/p/a.hoshi',
    'scripts/a/node_modules/p/b.hoshi',
    '.hidden/no.hoshi',
    'node_modules/no.hoshi',
  ]
  for (const file of names) await write(root, file, '')
  const result = await discoverFiles(root)
  expect(result).toEqual({
    files: {
      scripts: ['scripts/a/0.hoshi', 'scripts/a/A.hoshi', 'scripts/a/中.hoshi', 'scripts/z.hoshi'],
      locks: ['scripts/a.hoshi.lock', 'scripts/z.hoshi.lock'],
      characters: ['characters/hina.yaml'],
      unreadable: [],
    },
    diagnostics: [],
  })
})
it('项目目录和 scripts 中符号链接警告；其他符号链接不跟随且不警告', async () => {
  const { root } = await tempProject()
  await write(root, 'root.hoshi', '')
  await write(root, 'scripts/main.hoshi', '')
  await symlink(root, path.join(root, 'scripts/loop'), 'dir')
  await symlink(path.join(root, 'scripts/main.hoshi'), path.join(root, 'scripts/link.hoshi'))
  await symlink(path.join(root, 'scripts'), path.join(root, 'characters'), 'dir')
  await symlink(path.join(root, 'root.hoshi'), path.join(root, 'outside.hoshi'))
  const result = await discoverFiles(root)
  expect(result.files.scripts).toEqual(['scripts/main.hoshi'])
  expect(result.files.characters).toEqual([])
  expect(result.diagnostics.map((d) => [d.code, d.file])).toEqual([
    ['HS5102', 'characters'],
    ['HS5102', 'root.hoshi'],
    ['HS5102', 'scripts/link.hoshi'],
    ['HS5102', 'scripts/loop'],
  ])
})
it.each(['scripts', 'characters'])('%s 本身为符号链接时不进入并报告警告', async (directory) => {
  const { root } = await tempProject()
  await write(root, 'elsewhere/main.hoshi', '')
  await write(root, 'elsewhere/hina.yaml', '{}')
  await symlink(path.join(root, 'elsewhere'), path.join(root, directory), 'dir')
  const result = await discoverFiles(root)
  expect(result.files).toEqual({ scripts: [], locks: [], characters: [], unreadable: [] })
  expect(result.diagnostics).toMatchObject([
    {
      code: 'HS5102',
      severity: 'warning',
      file: directory,
      message: `${directory} is not part of the project: symbolic links are not followed`,
    },
  ])
})
it('plugins 只有隐藏条目不警告，有非隐藏条目只警告一次', async () => {
  const { root } = await tempProject()
  await write(root, 'plugins/.keep', '')
  expect((await discoverFiles(root)).diagnostics).toEqual([])
  await write(root, 'plugins/a.ts', '')
  await write(root, 'plugins/b.ts', '')
  expect((await discoverFiles(root)).diagnostics.map((d) => d.code)).toEqual(['HS5103'])
})
it('缺少 scripts 目录得到空列表', async () => {
  const { root } = await tempProject()
  await mkdir(path.join(root, 'characters'))
  expect(await discoverFiles(root)).toEqual({
    files: { scripts: [], locks: [], characters: [], unreadable: [] },
    diagnostics: [],
  })
})

it('plugins 中任何非隐藏条目均触发警告，但不会遍历其 node_modules', async () => {
  const { root } = await tempProject()
  await write(root, 'plugins/node_modules/pkg/example.hoshi', '')
  const result = await discoverFiles(root)
  expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['HS5103'])
  expect(result.files.scripts).toEqual([])
})
it('scripts 下无法列出的目录记为 unreadable，compileProject 不编译', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', 'export default {}')
  await write(root, 'scripts/main.hoshi', '# start\n@end\n')
  await write(root, 'scripts/hidden/old.hoshi', '# old\n@end\n')
  await chmod(path.join(root, 'scripts/hidden'), 0o000)
  const loaded = await loadProject(root)
  await chmod(path.join(root, 'scripts/hidden'), 0o755)
  expect(loaded.project?.files.unreadable).toEqual(['scripts/hidden'])
  expect(loaded.diagnostics).toMatchObject([{ code: 'HS5101', file: 'scripts/hidden' }])
  if (!loaded.project) throw new Error('project missing')
  expect(await compileProject(loaded.project)).toEqual({ diagnostics: [] })
})
