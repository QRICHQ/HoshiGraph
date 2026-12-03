import { symlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { compileProject, loadProject } from './project'
import { plugin, tempProject, write } from './test-support'

it('omits the missing entry diagnostic when compilation fails', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', 'export default {}')
  await write(root, 'scripts/main.hoshi', '# elsewhere\n@unknown\n')
  const loaded = await loadProject(root)
  if (!loaded.project) throw new Error('project missing')
  const result = await compileProject(loaded.project)
  if (!result.compile) throw new Error('source read failed')
  expect(result.compile.program).toBeUndefined()
  expect(result.compile.diagnostics.some((diagnostic) => diagnostic.severity === 'error')).toBe(
    true,
  )
  expect(result.diagnostics).toEqual([])
})
it('returns a project after individual character and plugin failures and leaves alias validation to the registry', async () => {
  const { root } = await tempProject()
  await write(
    root,
    'hoshi.config.ts',
    "export default {plugins:['missing'],aliases:{short:'absent.command'}}",
  )
  await write(root, 'characters/broken.yaml', 'name: 1')
  await write(root, 'characters/good.yaml', '{}')
  const loaded = await loadProject(root)
  expect(loaded.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['HS5105', 'HS5201'])
  expect(loaded.diagnostics.find((diagnostic) => diagnostic.code === 'HS5201')?.file).toBe(
    'hoshi.config.ts',
  )
  expect(loaded.project?.characters).toEqual({ good: { groups: {}, definition: {} } })
  expect(loaded.project?.env.registry.problems.map((problem) => problem.code)).toEqual(['HS2144'])
})
it('applies configured lint levels during compilation', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', "export default {plugins:['vn'],lint:{HS4101:'error'}}")
  await plugin(root, 'vn', {
    runtime:
      "export default {id:'vn',setup(api){api.command('say',{args:{text:{type:'text',positional:0}}})}}",
  })
  await write(root, 'scripts/main.hoshi', '# start\nwait 1s\n@end\n')
  const loaded = await loadProject(root)
  if (!loaded.project) throw new Error('project missing')
  const result = await compileProject(loaded.project)
  if (!result.compile) throw new Error('source read failed')
  expect(result.compile.diagnostics).toMatchObject([{ code: 'HS4101', severity: 'error' }])
  expect(result.compile.program).toBeUndefined()
})
it('reads the lockfile and creates tombstones for removed instructions at the configured version without writing to disk', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', "export default {version:'2.0.0'}")
  await write(root, 'scripts/main.hoshi', '# start\n@wait 1s\n@end\n')
  const loaded = await loadProject(root)
  if (!loaded.project) throw new Error('project missing')
  const first = await compileProject(loaded.project)
  if (!first.compile) throw new Error('source read failed')
  expect(first.compile.diagnostics).toEqual([])
  for (const lock of first.compile.locks)
    if (lock.text !== null) await write(root, lock.path, lock.text)
  await write(root, 'scripts/main.hoshi', '# start\n@end\n')
  const reloaded = await loadProject(root)
  if (!reloaded.project) throw new Error('project missing')
  const second = await compileProject(reloaded.project)
  if (!second.compile) throw new Error('source read failed')
  expect(second.diagnostics).toEqual([])
  expect(second.compile.diagnostics).toEqual([])
  expect(second.compile.locks).toHaveLength(1)
  expect(JSON.parse(second.compile.locks[0]?.text ?? '{}').tombstones).toMatchObject([
    { removedIn: '2.0.0' },
  ])
  // A second compile sees the same on-disk input, proving compileProject did not write its delta.
  expect((await compileProject(reloaded.project)).compile?.locks).toEqual(second.compile.locks)
})

it('checks logical asset names, kinds and source ranges only in projects with assets/', async () => {
  const { root } = await tempProject()
  await symlink(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
  )
  await write(
    root,
    'hoshi.config.ts',
    "export default {plugins:['@hoshigraph/plugin-std-stage','@hoshigraph/plugin-std-audio']}",
  )
  const file = 'scripts/main.hoshi'
  const source =
    '# start\n@scene bg/park\n@scene bg/missing\n@scene black\n@scene #102030\n@music bg/park\n@end\n'
  await write(root, file, source)
  const prototype = (await loadProject(root)).project
  if (!prototype) throw new Error('project missing')
  expect(prototype.env.assets).toBeUndefined()
  expect((await compileProject(prototype)).compile?.diagnostics).toEqual([])

  await write(root, 'assets/bg/park.png', '')
  await write(root, 'assets/theme.FLAC', '')
  await write(root, 'assets/plugin.custom', '')
  const loaded = (await loadProject(root)).project
  if (!loaded) throw new Error('project missing')
  const assets = loaded.env.assets
  expect(assets?.('mask', 'bg/park')).toBe(true)
  expect(assets?.('audio', 'theme')).toBe(true)
  expect(assets?.('play', 'inspect')).toBe(true)
  expect(assets?.('screen', 'phone')).toBe(true)
  expect(assets?.(undefined, 'plugin')).toBe(true)
  expect(assets?.('custom', 'absent')).toBe(false)
  const result = await compileProject(loaded)
  const missing = [
    ['image', 'bg/missing'],
    ['audio', 'bg/park'],
  ] as const
  expect(result.compile?.diagnostics).toMatchObject(
    missing.map(([kind, name]) => {
      const start = source.lastIndexOf(name)
      return {
        code: 'HS2217',
        severity: 'error',
        file,
        message: `Unknown ${kind} asset: ${name} (no assets/${name}.* file)`,
        range: { start, end: start + name.length },
      }
    }),
  )
})
