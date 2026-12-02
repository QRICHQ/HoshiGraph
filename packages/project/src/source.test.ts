import { rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { compileProject, loadProject } from './project'
import { readSource } from './source'
import { tempProject, write } from './test-support'

it('preserves BOM and line endings during strict UTF-8 decoding', async () => {
  const { root } = await tempProject()
  const text = '\ufeff# start\r\n@end\r\n'
  await write(root, 'scripts/main.hoshi', text)
  expect(await readSource(root, 'scripts/main.hoshi')).toEqual({ text, diagnostics: [] })
})
it('reports HS5101 and returns no compilation result for invalid UTF-8', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', 'export default {}')
  await write(root, 'scripts/bad.hoshi', new Uint8Array([0xc3, 0x28]))
  await write(root, 'scripts/main.hoshi', '# start\n@end\n')
  const loaded = await loadProject(root)
  if (!loaded.project) throw new Error('project missing')
  const result = await compileProject(loaded.project)
  expect(result.diagnostics).toMatchObject([
    {
      code: 'HS5101',
      file: 'scripts/bad.hoshi',
      message: 'Cannot read scripts/bad.hoshi: not valid UTF-8',
    },
  ])
  expect(result).not.toHaveProperty('compile')
})
it('reports only the error code for I/O failures', async () => {
  const { root } = await tempProject()
  expect((await readSource(root, 'missing.hoshi')).diagnostics).toMatchObject([
    { code: 'HS5101', message: 'Cannot read missing.hoshi: ENOENT' },
  ])
})

it.each(['invalid-utf8', 'missing'] as const)(
  'skips compilation when a lockfile read fails for %s',
  async (failure) => {
    const { root } = await tempProject()
    await write(root, 'hoshi.config.ts', 'export default {}')
    await write(root, 'scripts/main.hoshi', '# start\n@end\n')
    const lock = 'scripts/main.hoshi.lock'
    await write(root, lock, '{}')
    const loaded = await loadProject(root)
    if (!loaded.project) throw new Error('project missing')
    if (failure === 'invalid-utf8') await write(root, lock, new Uint8Array([0xff]))
    else await rm(path.join(root, lock))
    const result = await compileProject(loaded.project)
    expect(result.diagnostics).toMatchObject([{ code: 'HS5101', file: lock }])
    expect(result).not.toHaveProperty('compile')
  },
)
