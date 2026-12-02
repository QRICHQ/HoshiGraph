import { mkdir, symlink } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { findProject } from './locate'
import { loadProject } from './project'
import { tempProject, write } from './test-support'

it('finds the nearest regular config file by searching upward', async () => {
  const location = await tempProject()
  await write(location.root, 'hoshi.config.ts', 'export default {}')
  await write(location.root, 'nested/hoshi.config.ts', 'export default {}')
  await mkdir(path.join(location.root, 'nested/deep'))
  expect(await findProject(path.join(location.root, 'nested/deep'))).toEqual({
    location: {
      root: path.join(location.root, 'nested'),
      configPath: path.join(location.root, 'nested/hoshi.config.ts'),
    },
    diagnostics: [],
  })
  expect(await findProject(location.root)).toEqual({ location, diagnostics: [] })
})
it('rejects config files with other extensions, directories and symlinks', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.js', 'export default {}')
  await write(root, 'hoshi.config.mts', 'export default {}')
  await mkdir(path.join(root, 'hoshi.config.ts'))
  await mkdir(path.join(root, 'child'))
  await symlink(path.join(root, 'hoshi.config.js'), path.join(root, 'child/hoshi.config.ts'))
  expect(await findProject(path.join(root, 'child'))).toMatchObject({
    diagnostics: [{ code: 'HS5001', severity: 'error' }],
  })
  expect((await loadProject(root)).diagnostics).toMatchObject([
    { code: 'HS5001', severity: 'error' },
  ])
})
