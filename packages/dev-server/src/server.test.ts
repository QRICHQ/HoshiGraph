import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Vm } from '@hoshigraph/core'
import { loadProject } from '@hoshigraph/project'
import type { GameBundle } from '@hoshigraph/runtime'
import { expect, it, onTestFinished, vi } from 'vitest'
import { scanAssets } from './assets'
import { generateBundle } from './bundle'
import { createDevServer } from './index'

const workspace = fileURLToPath(new URL('../../../', import.meta.url))
const fixture = path.join(workspace, 'packages/project/src/__fixtures__/projects/01-galgame')
async function temp(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'hoshi-dev-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  return root
}
async function project(): Promise<string> {
  const root = await temp()
  await cp(fixture, root, { recursive: true })
  await symlink(
    path.join(workspace, 'packages/project/node_modules'),
    path.join(root, 'node_modules'),
  )
  return root
}
it('generates the galgame bundle with ordered browser plugins and render-only definitions', async () => {
  const bundle = await generateBundle(fixture, { workspace, write: false })
  expect(bundle.diagnostics).toEqual([])
  expect(bundle.plugins.map((plugin) => plugin.id)).toEqual(['audio', 'stage', 'vn'])
  expect(bundle.plugins.every((plugin) => plugin.module.endsWith('/src/index.ts'))).toBe(true)
  expect(bundle.data?.definitions.hina?.sprite).toBeDefined()
  expect(bundle.data?.characters.hina).not.toHaveProperty('sprite')
  expect(bundle.data?.assets).toEqual({})
  expect(bundle.code).toContain('export default game')
})
it('uses manifest runtime entries outside the workspace', async () => {
  const bundle = await generateBundle(fixture, { write: false })
  expect(bundle.diagnostics).toEqual([])
  expect(bundle.plugins.every((plugin) => plugin.module.endsWith('/dist/runtime.js'))).toBe(true)
})
it('reloads config and assets, preserves migration imports, and rejects compile errors', async () => {
  const root = await project()
  expect((await generateBundle(root, { workspace, fresh: true })).title).toBe('放学后的雨')
  await writeFile(
    path.join(root, 'hoshi.config.ts'),
    "export default { title: 'Changed', plugins: ['@hoshigraph/plugin-std-vn'], migrate: (save) => save }\n",
  )
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\nChanged text\n@end\n')
  await mkdir(path.join(root, 'assets'))
  await writeFile(path.join(root, 'assets/sound.ogg'), '')
  const changed = await generateBundle(root, { workspace, fresh: true })
  expect(changed.diagnostics).toEqual([])
  expect(changed.title).toBe('Changed')
  expect(changed.data?.assets).toEqual({ sound: '/assets/sound.ogg' })
  expect(changed.code).toContain('game.migrate = config.migrate')
  const lock = await readFile(path.join(root, 'scripts/main.hoshi.lock'), 'utf8')
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@missing\n')
  const broken = await generateBundle(root, { workspace, fresh: true })
  expect(broken.code).toBeUndefined()
  expect(broken.diagnostics).toContainEqual(
    expect.objectContaining({ code: 'HS2101', file: 'scripts/main.hoshi', line: 2 }),
  )
  expect(await readFile(path.join(root, 'scripts/main.hoshi.lock'), 'utf8')).toBe(lock)
})
it('selects preferred image/audio formats, deterministic fallbacks and escaped URLs', async () => {
  const root = await temp(),
    assets = path.join(root, 'assets')
  await mkdir(path.join(assets, 'bg'), { recursive: true })
  for (const name of [
    'bg/room.jpg',
    'bg/room.png',
    'bg/room.webp',
    'bg/room.avif',
    'theme.m4a',
    'theme.mp3',
    'theme.ogg',
    'odd.b',
    'odd.a',
    'space #.png',
    'black.png',
  ])
    await writeFile(path.join(assets, name), '')
  const warn = vi.fn()
  expect(await scanAssets(root, { warn })).toEqual({
    'bg/room': '/assets/bg/room.avif',
    theme: '/assets/theme.ogg',
    odd: '/assets/odd.a',
    'space #': '/assets/space%20%23.png',
  })
  expect(warn).toHaveBeenCalledTimes(3)
  expect((await scanAssets(root, { warn, base: './' }))['bg/room']).toBe('./assets/bg/room.avif')
  const filtered = await scanAssets(root, { warn, exclude: path.join(assets, 'bg') })
  expect(filtered).not.toHaveProperty('bg/room')
  expect(filtered.theme).toBe('/assets/theme.ogg')
  expect(await scanAssets(await temp())).toEqual({})
})
it('serves virtual HTML, browser modules, assets and recompiles script/config changes on port 0', async () => {
  const root = await project()
  await mkdir(path.join(root, 'assets'))
  await writeFile(path.join(root, 'assets/test.png'), 'image')
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@scene test\n@end\n')
  await mkdir(path.join(root, 'theme'))
  await writeFile(path.join(root, 'theme/b-choice.css'), '.hg-choice{}')
  await writeFile(path.join(root, 'theme/a-base.css'), ':root{}')
  await writeFile(path.join(root, 'theme/notes.txt'), '')
  const server = await createDevServer({ root, port: 0, host: '127.0.0.1' })
  onTestFinished(() => server.close())
  const html = await fetch(server.url).then((r) => r.text())
  expect(html).toContain('放学后的雨')
  expect(html).toContain('/@id/virtual:hoshi/entry')
  const entry = await fetch(`${server.url}@id/virtual:hoshi/entry`)
  expect(entry.status).toBe(200)
  const code = await entry.text()
  expect(code).toContain('startGame')
  expect(code).toContain('default.css')
  // Project themes load after the default theme, in file-name order.
  const order = ['default.css', '/theme/a-base.css', '/theme/b-choice.css'].map((n) =>
    code.indexOf(n),
  )
  expect(order.every((at, i) => at >= 0 && (i === 0 || at > (order[i - 1] ?? 0)))).toBe(true)
  expect(code).not.toContain('notes.txt')
  const gameUrl = `${server.url}@id/__x00__virtual:hoshi/game`
  const response = await fetch(gameUrl)
  expect(response.status).toBe(200)
  expect(await response.text()).toContain('definitions')
  expect(await fetch(`${server.url}assets/test.png`).then((r) => r.text())).toBe('image')
  const agents = path.join(root, 'AGENTS.md')
  const markers = 'Notes\n<!-- hoshi:generated:start -->old<!-- hoshi:generated:end -->'
  await writeFile(agents, markers)
  const config = path.join(root, 'hoshi.config.ts')
  await writeFile(config, (await readFile(config, 'utf8')).replace('放学后的雨', 'New title'))
  await vi.waitFor(
    async () => expect(await fetch(server.url).then((r) => r.text())).toContain('New title'),
    { timeout: 5000 },
  )
  expect(await readFile(agents, 'utf8')).toContain('## Commands')
  await writeFile(agents, markers)
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@notInstalled\n')
  await vi.waitFor(
    async () => {
      const text = await fetch(server.url).then((r) => r.text())
      expect(text).toContain('scripts/main.hoshi:2:')
      expect(text).not.toContain('id="game"')
    },
    { timeout: 5000 },
  )
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\nRecovered\n@end\n')
  await vi.waitFor(
    async () => expect(await fetch(server.url).then((r) => r.text())).toContain('id="game"'),
    { timeout: 5000 },
  )
  expect(await fetch(gameUrl).then((r) => r.text())).toContain('Recovered')
  expect(await readFile(agents, 'utf8')).toBe(markers)
})
it('refreshes asset diagnostics when files are added, renamed and removed', async () => {
  const root = await project()
  const assets = path.join(root, 'assets')
  await mkdir(assets)
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@scene forest\n@end\n')
  const server = await createDevServer({ root, port: 0, host: '127.0.0.1' })
  onTestFinished(() => server.close())
  const expectPage = (fragment: string) =>
    vi.waitFor(
      async () => expect(await fetch(server.url).then((r) => r.text())).toContain(fragment),
      { timeout: 5000 },
    )
  const file = path.join(assets, 'forest.png')
  await expectPage('HS2217')
  await writeFile(file, '')
  await expectPage('id="game"')
  await rename(file, path.join(assets, 'woods.png'))
  await expectPage('HS2217')
  await rename(path.join(assets, 'woods.png'), file)
  await expectPage('id="game"')
  await rm(file)
  await expectPage('HS2217')
})
it('serves initial project errors instead of a broken game', async () => {
  const root = await project()
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@missing\n')
  const server = await createDevServer({ root, port: 0, host: '127.0.0.1' })
  onTestFinished(() => server.close())
  const html = await fetch(server.url).then((r) => r.text())
  expect(html).toContain('scripts/main.hoshi:2:')
  expect(html).not.toContain('startGame')
  expect(html).not.toContain('id="game"')
})

it('bundles shell defaults and configured screens/gallery with source-ordered endings', async () => {
  const root = await project()
  await writeFile(
    path.join(root, 'scripts/main.hoshi'),
    '# start\n@if true\n  @end B\n@else\n  @end A\n# other\n@end B\n',
  )
  const defaults = await generateBundle(root, { workspace, fresh: true, write: false })
  expect(defaults.diagnostics).toEqual([])
  expect(defaults.data).toMatchObject({
    screens: { splash: false, title: {} },
    gallery: { cg: [], music: [] },
    endings: ['B', 'A'],
  })
  await writeFile(
    path.join(root, 'hoshi.config.ts'),
    "export default { screens: { splash: [{src:'logo'}], title: false }, gallery: { cg: ['cg/one'], music: [{asset:'theme', title:'Theme'}] } }",
  )
  const configured = await generateBundle(root, { workspace, fresh: true, write: false })
  expect(configured.diagnostics).toEqual([])
  expect(configured.data).toMatchObject({
    screens: { splash: [{ src: 'logo', duration: 3000, skippable: true }], title: false },
    gallery: { cg: ['cg/one'], music: [{ asset: 'theme', title: 'Theme' }] },
    endings: ['B', 'A'],
  })
})

it('HMR keeps the old bundle on errors, delivers mapped diagnostics and reports asset hashes', async () => {
  const root = await project()
  await mkdir(path.join(root, 'assets'))
  await writeFile(path.join(root, 'assets/bg.png'), 'old')
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@scene bg\n@end\n')
  await mkdir(path.join(root, 'logic'))
  const logic = path.join(root, 'logic/route.ts')
  await writeFile(logic, 'export const route = () => 1')
  const server = await createDevServer({ root, port: 0, host: '127.0.0.1' })
  onTestFinished(() => server.close())
  const entry = await fetch(`${server.url}@id/virtual:hoshi/entry`).then((r) => r.text())
  expect(entry).toContain('handle.reload(next.default)')
  expect(entry).toContain('handle.diagnostics(list)')
  expect(entry).toContain('report')
  const gameUrl = `${server.url}@id/__x00__virtual:hoshi/game`
  const before = await fetch(gameUrl).then((r) => r.text())
  const client = await fetch(`${server.url}@vite/client`).then((r) => r.text())
  const token = /const wsToken = "([^"]+)"/.exec(client)?.[1]
  expect(token).toBeTruthy()
  const socket = new WebSocket(`${server.url.replace(/^http/, 'ws')}?token=${token}`, 'vite-hmr')
  const messages: Record<string, unknown>[] = []
  socket.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))))
  await new Promise<void>((resolve) =>
    socket.addEventListener('open', () => resolve(), { once: true }),
  )
  onTestFinished(() => socket.close())
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@missing\n')
  await vi.waitFor(() =>
    expect(messages).toContainEqual(
      expect.objectContaining({
        type: 'custom',
        event: 'hoshi:diagnostics',
        data: expect.arrayContaining([expect.objectContaining({ code: 'HS2101', line: 2 })]),
      }),
    ),
  )
  expect(await fetch(gameUrl).then((r) => r.text())).toBe(before)
  expect(messages.some((message) => message.type === 'full-reload')).toBe(false)
  messages.length = 0
  await writeFile(path.join(root, 'assets/bg.png'), 'changed')
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\nRecovered\n@end\n')
  await vi.waitFor(
    () => expect(messages).toContainEqual(expect.objectContaining({ type: 'update' })),
    { timeout: 5000 },
  )
  expect(messages).toContainEqual({ type: 'custom', event: 'hoshi:diagnostics', data: [] })
  expect(messages.some((message) => message.type === 'full-reload')).toBe(false)
  const after = await fetch(gameUrl).then((r) => r.text())
  expect(after).toContain('Recovered')
  expect(after).toContain('assetHashes')
  expect(after).not.toBe(before)
  await writeFile(logic, 'export const route = () => 2')
  const digest = (await generateBundle(root, { workspace, fresh: true, write: false })).data
    ?.content.logic
  if (!digest) throw new Error('Missing edited logic digest')
  expect(after).not.toContain(digest)
  await vi.waitFor(
    async () => expect(await fetch(gameUrl).then((r) => r.text())).toContain(digest),
    { timeout: 5000 },
  )
})

it('compiles logic exports and refreshes imported helpers through the Vite module loader', async () => {
  const { createServer } = await import('vite')
  const root = await project()
  await mkdir(path.join(root, 'logic'))
  await writeFile(path.join(root, 'helper.ts'), 'export const score = 2\n')
  await writeFile(
    path.join(root, 'logic/route.ts'),
    "import { score } from '../helper'; export function route() { return score }\n",
  )
  await writeFile(
    path.join(root, 'scripts/main.hoshi'),
    '@state\n  score = 0\n# start\n$ score = route()\n@end\n',
  )
  const server = await createServer({
    configFile: false,
    root,
    ssr: { noExternal: true },
    resolve: { conditions: ['@hoshigraph/source', 'module', 'development'] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  })
  onTestFinished(() => server.close())
  const loadModule = (file: string) => server.ssrLoadModule(file)
  const first = await generateBundle(root, { workspace, loadModule })
  expect(first.diagnostics).toEqual([])
  expect(first.code).toContain('game.functions = functions')
  expect((await loadModule(path.join(root, 'logic/route.ts'))).route()).toBe(2)
  await writeFile(path.join(root, 'helper.ts'), 'export const score = 9\n')
  server.environments.ssr?.moduleGraph.invalidateAll()
  const next = await generateBundle(root, { workspace, loadModule })
  expect(next.diagnostics).toEqual([])
  expect(first.data?.content.logic).toMatch(/^[a-f0-9]{64}$/)
  expect(next.data?.content.logic).not.toBe(first.data?.content.logic)
  expect((await loadModule(path.join(root, 'logic/route.ts'))).route()).toBe(9)
  await writeFile(path.join(root, 'logic/route.ts'), 'export function route() { return 3 }')
  server.environments.ssr?.moduleGraph.invalidateAll()
  const edited = await generateBundle(root, { workspace, loadModule })
  expect(edited.diagnostics).toEqual([])
  expect(edited.data?.content.logic).not.toBe(next.data?.content.logic)
  expect((await loadModule(path.join(root, 'logic/route.ts'))).route()).toBe(3)
})

it('registers identical Node and bundled logic functions and enforces reactive placement', async () => {
  const root = await project()
  await mkdir(path.join(root, 'logic'))
  await writeFile(
    path.join(root, 'hoshi.config.ts'),
    "export default { plugins: ['@hoshigraph/fixture-plugin-room'] }",
  )
  await writeFile(
    path.join(root, 'logic/generator.ts'),
    `
    import { random } from '@hoshigraph/plugin-sdk'
    export const draw = random((rng, limit: number) => rng.int(1, limit))
    export const deal = random('cards', (rng, n: number, faces: number[]) => rng.sample(faces, n))
    export function sum(a: number, b: number) { return a + b }
  `,
  )
  const script = path.join(root, 'scripts/main.hoshi')
  await writeFile(
    script,
    '@state\n  result = []\n# start\n$ result = [sum(1,2), draw(6), deal(2, [1,2,3])]\n@end\n',
  )
  const nodeProject = (await loadProject(root)).project
  if (!nodeProject) throw new Error('Missing project')
  const bundle = await generateBundle(root, { workspace, write: false })
  expect(bundle.diagnostics).toEqual([])
  if (!bundle.code) throw new Error('Missing bundle')
  // Execute the actual generated ES module, including its imports and registration calls.
  const file = path.join(root, 'bundle.mjs')
  await writeFile(file, bundle.code)
  const game: GameBundle = (await import(file)).default
  for (const functions of [nodeProject.runtime.functions, game.functions]) {
    expect(functions).toMatchObject({
      draw: { effect: 'random', minArgs: 1 },
      deal: { effect: 'random', minArgs: 2 },
      sum: { effect: 'read', minArgs: 2 },
    })
    const vm = Vm.start({
      program: game.program,
      entry: game.entry,
      seed: 0,
      commands: {},
      functions,
    })
    expect(vm.status).toBe('ended')
    expect(vm.state.rng).toEqual({
      seed: 0,
      counter: 0,
      streams: { 'logic.draw': 1, 'logic.cards': 2 },
    })
    expect(vm.state.vars.result).toEqual([3, 4, [3, 2]])
  }
  await writeFile(script, '# start\n@room hall\n  @hotspot lamp\n    sprite=$(draw(6))\n@end\n')
  const invalid = await generateBundle(root, { workspace, write: false })
  expect(invalid.code).toBeUndefined()
  expect(invalid.diagnostics).toContainEqual(
    expect.objectContaining({ code: 'HS2219', file: 'scripts/main.hoshi' }),
  )
})

it('re-registers single-file plugin code and remounts a parked command after a helper edit', async () => {
  const { createServer } = await import('vite')
  const { createSession } = await import('../../runtime/src/session')
  const { createMemoryStorage } = await import('../../runtime/src/storage')
  const root = await project()
  await mkdir(path.join(root, 'plugins/lib'), { recursive: true })
  const helper = path.join(root, 'plugins/lib/message.ts')
  await writeFile(helper, "export const message = 'first'")
  const entry = path.join(root, 'plugins/panel.ts')
  await writeFile(
    entry,
    `
    import { definePlugin } from '@hoshigraph/plugin-sdk'
    import { message } from './lib/message.ts'
    export default definePlugin({id:'panel', setup(api) {
      api.command('show', {foreground:true, run:ctx=>ctx.park(null),
        mount(ctx){ctx.ui.mount('dialog.textbox', () => ({message}))}})
    }})`,
  )
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@panel.show\n@end\n')
  const server = await createServer({
    root,
    configFile: false,
    ssr: { noExternal: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  })
  onTestFinished(() => server.close())
  const loadModule = (file: string) => server.ssrLoadModule(file)
  async function game() {
    const bundle = await generateBundle(root, { workspace, loadModule })
    expect(bundle.diagnostics).toEqual([])
    expect(bundle.plugins.at(-1)).toMatchObject({
      id: 'panel',
      module: entry,
      meta: { version: '0.0.0', dependsOn: ['audio', 'stage', 'vn'] },
    })
    if (!bundle.code) throw new Error('Missing game module')
    const file = path.join(root, 'game.mjs')
    await writeFile(file, bundle.code)
    return (await loadModule(file)).default as GameBundle
  }
  const session = await createSession({
    game: await game(),
    storage: createMemoryStorage(),
    dev: true,
    onError: vi.fn(),
  })
  onTestFinished(() => session.dispose())
  session.restart()
  expect(session.frame(0, false)?.ui[0]?.props).toEqual({ message: 'first' })
  await writeFile(helper, "export const message = 'second'")
  const added = path.join(root, 'plugins/extra.ts')
  await writeFile(added, "export default { id:'extra', setup(api){ api.command('added', {}) } }")
  server.environments.ssr?.moduleGraph.invalidateAll()
  expect(session.reload(await game()).how).toBe('exact')
  expect(session.frame(0, false)?.ui[0]?.props).toEqual({ message: 'second' })
  expect(Object.hasOwn(session.runtime.commands, 'extra.added')).toBe(true)
  await rm(added)
  server.environments.ssr?.moduleGraph.invalidateAll()
  expect(session.reload(await game()).how).toBe('exact')
  expect(Object.hasOwn(session.runtime.commands, 'extra.added')).toBe(false)
})

it('loads a JSX plugin that imports React, ui-kit and a CommonJS library in the real dev server', async () => {
  const root = await temp()
  await cp(fixture, root, { recursive: true })
  await mkdir(path.join(root, 'node_modules/@hoshigraph'), { recursive: true })
  for (const [name, dir] of [
    ['plugin-sdk', 'packages/plugin-sdk'],
    ['ui-kit', 'packages/ui-kit'],
    ['plugin-std-vn', 'plugins/std-vn'],
    ['plugin-std-stage', 'plugins/std-stage'],
    ['plugin-std-audio', 'plugins/std-audio'],
  ] as const)
    await symlink(path.join(workspace, dir), path.join(root, 'node_modules/@hoshigraph', name))
  // CommonJS dependencies a project plugin may read during setup.
  for (const name of ['react', 'howler'])
    await symlink(
      path.join(workspace, 'packages/runtime/node_modules', name),
      path.join(root, 'node_modules', name),
    )
  await mkdir(path.join(root, 'plugins'))
  await writeFile(
    path.join(root, 'plugins/box.tsx'),
    `import { definePlugin, type TextboxProps } from '@hoshigraph/plugin-sdk'
import { Textbox } from '@hoshigraph/ui-kit'
import { Howler } from 'howler'
const muted = Howler.volume() >= 0
const Box = (props: TextboxProps) => <section className="box" data-muted={muted}><Textbox {...props} /></section>
export default definePlugin({ id: 'box', setup(api) { api.ui.slot('dialog.textbox', Box) } })
`,
  )
  const server = await createDevServer({ root, port: 0, host: '127.0.0.1' })
  onTestFinished(() => server.close())
  const html = await fetch(server.url).then((r) => r.text())
  expect(html).not.toContain('HS5203')
  expect(html).toContain('id="game"')
  const game = await fetch(`${server.url}@id/__x00__virtual:hoshi/game`).then((r) => r.text())
  expect(game).toContain('plugins/box.tsx')
})

it('synchronizes only existing marked instructions after a successful project reload', async () => {
  const root = await project()
  const agents = path.join(root, 'AGENTS.md')
  const claude = path.join(root, 'CLAUDE.md')
  const reload = () => generateBundle(root, { workspace, fresh: true, syncAgents: true })
  expect((await reload()).code).toBeDefined()
  await expect(readFile(agents)).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(agents, 'Handwritten only.')
  await reload()
  expect(await readFile(agents, 'utf8')).toBe('Handwritten only.')
  const initial = 'Notes\n<!-- hoshi:generated:start -->old<!-- hoshi:generated:end -->\nTail'
  await writeFile(agents, initial)
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@unknown\n')
  expect((await reload()).code).toBeUndefined()
  expect(await readFile(agents, 'utf8')).toBe(initial)
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@end\n')
  await writeFile(path.join(root, 'characters/hina.yaml'), 'name: Changed')
  expect((await reload()).code).toBeDefined()
  const synced = await readFile(agents, 'utf8')
  expect(synced).toMatch(/^Notes\n<!--[\s\S]*<!-- hoshi:generated:end -->\nTail$/)
  expect(synced).toContain('`hina` — Changed')
  await expect(readFile(claude)).rejects.toMatchObject({ code: 'ENOENT' })
})
