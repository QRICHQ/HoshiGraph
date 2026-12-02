import { mkdir, symlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { compileProject, loadProject } from '../project'
import { runtimeOptions } from '../run'
import { plugin, tempProject, write } from '../test-support'

it('registers sorted file plugins on the package host and hashes only their code in content.logic', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', "export default { plugins: ['provider'] }")
  await plugin(root, 'provider', {
    manifest: { provides: ['score'] },
    runtime: "export default {id:'provider', setup(api){api.provide('score', {get:()=>7})}}",
  })
  const entry =
    "import { bonus } from './lib/bonus.mts'; export default {id:'z', setup(api){const s=api.use('score'); api.fn('score',{minArgs:0,call:()=>s.get()+bonus})}}"
  await write(root, 'plugins/z.ts', entry)
  await write(root, 'plugins/a.tsx', "export default {id:'a', setup(){}}")
  await write(root, 'plugins/lib/bonus.mts', 'export const bonus = 2')
  await write(root, 'scripts/main.hoshi', '# start\n@end\n')
  const loaded = await loadProject(root)
  expect(loaded.diagnostics).toEqual([])
  const project = loaded.project
  if (!project) throw new Error('Missing project')
  expect(project.projectPlugins.map((p) => p.id)).toEqual(['a', 'z'])
  expect(Object.keys(project.runtime.plugins)).toEqual(['provider', 'a', 'z'])
  expect(project.runtime.functions.score?.call({} as never)).toBe(9)
  const ir = (await compileProject(project)).compile?.program
  if (!ir) throw new Error('Missing program')
  const content = async () => {
    const result = await runtimeOptions(project, ir)
    expect(result.diagnostics).toEqual([])
    return result.options?.content
  }
  const first = await content()
  expect(first).toMatchObject({
    plugins: { provider: '1.0.0' },
    logic: expect.stringMatching(/^[a-f0-9]{64}$/),
  })
  expect(first?.plugins).toEqual({ provider: '1.0.0' })
  await write(root, 'plugins/lib/bonus.mts', 'export const bonus = 3')
  const edited = await content()
  expect(edited?.logic).not.toBe(first?.logic)
  await write(root, 'plugins/z.ts', `${entry}\n`)
  expect((await content())?.logic).not.toBe(edited?.logic)
})

it('reports entry errors at the file and skips colliding entries before import', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', "export default { plugins: ['pkg'] }")
  await plugin(root, 'pkg')
  for (const [name, source] of [
    ['bad.ts', "export default {id:'other', setup(){}}"],
    ['broken.ts', "throw new Error('import failed')"],
    ['dup.ts', "export default {id:'dup', setup(){}}"],
    ['dup.tsx', "throw new Error('should not import')"],
    ['pkg.ts', "throw new Error('should not import')"],
    ['shape.ts', 'export default {}'],
  ] as const)
    await write(root, `plugins/${name}`, source)
  const result = await loadProject(root)
  expect(result.diagnostics.map((d) => [d.code, d.severity, d.file])).toEqual([
    ['HS5103', 'error', 'plugins/bad.ts'],
    ['HS5203', 'error', 'plugins/broken.ts'],
    ['HS5209', 'error', 'plugins/dup.tsx'],
    ['HS5209', 'error', 'plugins/pkg.ts'],
    ['HS5204', 'error', 'plugins/shape.ts'],
  ])
})

it('project plugins cannot publish services to their siblings', async () => {
  const { root } = await tempProject()
  await write(root, 'hoshi.config.ts', 'export default {}')
  await write(root, 'plugins/a.ts', "export default {id:'a',setup(api){api.provide('private',{})}}")
  await write(root, 'plugins/b.ts', "export default {id:'b',setup(api){api.use('private')}}")
  expect((await loadProject(root)).diagnostics).toMatchObject([
    {
      code: 'HS5210',
      file: 'plugins/a.ts',
      message: expect.stringContaining('not declared in provides'),
    },
    { code: 'HS5210', file: 'plugins/b.ts', message: expect.stringContaining('unavailable') },
  ])
})

it('loads TSX, enums and typed module dependencies without an injected loader', async () => {
  const { root } = await tempProject()
  await mkdir(path.join(root, 'node_modules'))
  await symlink(
    fileURLToPath(new URL('../../../plugin-sdk/node_modules/react', import.meta.url)),
    path.join(root, 'node_modules/react'),
  )
  await write(
    root,
    'hoshi.config.ts',
    "enum Name { Demo = 'Demo' }; export default {title:Name.Demo}",
  )
  await write(
    root,
    'logic/score.ts',
    'enum Score { Win = 42 }; export function score() {return Score.Win}',
  )
  await write(root, 'plugins/lib/label.cts', "enum Label { Demo = 'demo' }; export = Label.Demo")
  await write(
    root,
    'plugins/test.tsx',
    "import {createRequire} from 'node:module'; const label = createRequire(import.meta.url)('./lib/label.cts'); export default {id:'test',setup(api){api.ui.slot('dialog.textbox', () => <div>{label}</div>)}}",
  )
  const { project, diagnostics } = await loadProject(root)
  expect(diagnostics).toEqual([])
  expect(project?.config.title).toBe('Demo')
  expect(project?.runtime.functions.score?.call({} as never)).toBe(42)
  const slot = project?.runtime.slots['dialog.textbox']?.component
  if (typeof slot !== 'function') throw new Error('Missing textbox')
  expect(slot()).toMatchObject({ type: 'div', props: { children: 'demo' } })
})

it('refreshes the project plugin entry with fresh and delegates imports to an injected loader', async () => {
  const { root, configPath } = await tempProject()
  await write(root, 'hoshi.config.ts', 'export default {}')
  const file = path.join(root, 'plugins/probe.ts')
  const source = (name: string) =>
    `export default {id:'probe',setup(api){api.command('${name}',{})}}`
  await write(root, 'plugins/probe.ts', source('first'))
  expect((await loadProject(root)).project?.runtime.commands).toHaveProperty(['probe.first'])
  await write(root, 'plugins/probe.ts', source('second'))
  expect((await loadProject(root, { fresh: true })).project?.runtime.commands).toHaveProperty([
    'probe.second',
  ])
  const requested: string[] = []
  const injected = await loadProject(root, {
    fresh: true,
    async loadModule(path) {
      requested.push(path)
      return { default: path === configPath ? {} : { id: 'probe', setup() {} } }
    },
  })
  expect(requested).toEqual([configPath, file])
  expect(injected.diagnostics).toEqual([])
  expect(injected.project?.runtime.commands).toEqual({})
})
