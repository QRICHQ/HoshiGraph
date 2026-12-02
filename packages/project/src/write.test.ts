import { chmod, readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { tempProject, write } from './test-support'
import { writeLocks, writeSource } from './write'

it('preserves permission bits on atomic replacement and leaves no temporary file', async () => {
  const { root } = await tempProject()
  await write(root, 'scripts/main.hoshi', 'old')
  await chmod(path.join(root, 'scripts/main.hoshi'), 0o640)
  expect(await writeSource(root, 'scripts/main.hoshi', 'new\n')).toEqual([])
  expect(await readFile(path.join(root, 'scripts/main.hoshi'), 'utf8')).toBe('new\n')
  expect((await stat(path.join(root, 'scripts/main.hoshi'))).mode & 0o777).toBe(0o640)
  expect(await readdir(path.join(root, 'scripts'))).toEqual(['main.hoshi'])
})
it('deletes a file for null and tolerates a missing file', async () => {
  const { root } = await tempProject()
  await write(root, 'scripts/main.hoshi.lock', '{}')
  expect(await writeSource(root, 'scripts/main.hoshi.lock', null)).toEqual([])
  expect(await writeSource(root, 'scripts/main.hoshi.lock', null)).toEqual([])
  expect(await readdir(path.join(root, 'scripts'))).toEqual([])
})
it('reports HS5301 on write failure', async () => {
  const { root } = await tempProject()
  expect(await writeSource(root, 'missing/main.hoshi', 'x')).toEqual([
    {
      code: 'HS5301',
      severity: 'error',
      message: 'Cannot write missing/main.hoshi: ENOENT',
      file: 'missing/main.hoshi',
    },
  ])
})
it('reports HS5302 for each lockfile needing an update without writing in frozen mode', async () => {
  const { root } = await tempProject()
  await write(root, 'scripts/a.hoshi.lock', 'old')
  const updates = [
    { path: 'scripts/a.hoshi.lock', text: 'new' },
    { path: 'scripts/b.hoshi.lock', text: null },
  ]
  const frozen = await writeLocks(root, updates, { frozen: true })
  expect(frozen.map((d) => [d.code, d.file])).toEqual([
    ['HS5302', 'scripts/a.hoshi.lock'],
    ['HS5302', 'scripts/b.hoshi.lock'],
  ])
  expect(await readFile(path.join(root, 'scripts/a.hoshi.lock'), 'utf8')).toBe('old')
  expect(await writeLocks(root, updates)).toEqual([])
  expect(await readFile(path.join(root, 'scripts/a.hoshi.lock'), 'utf8')).toBe('new')
})
