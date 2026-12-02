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
