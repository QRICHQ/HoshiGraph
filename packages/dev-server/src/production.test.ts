import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPluginHost, Vm } from '@hoshigraph/core'
import type { GameBundle } from '@hoshigraph/runtime'
import { build } from 'vite'
import { expect, it, onTestFinished, vi } from 'vitest'
import { buildGame } from './build'
import { generateBundle, isInside } from './bundle'

async function productionCode(entry: string) {
  vi.stubEnv('NODE_ENV', 'production')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { conditions: ['@hoshigraph/source', 'module', 'browser', 'production'] },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL(entry, import.meta.url)),
        formats: ['es'],
      },
    },
  })
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) =>
    'output' in item ? item.output : [],
  )
  const code = outputs.map((item) => (item.type === 'chunk' ? item.code : '')).join('\n')
  return { code, outputs }
}

it('excludes the debug protocol and recorder from production browser bundles', async () => {
  const { code, outputs } = await productionCode('../../runtime/src/session.ts')
  expect(code).toContain('createSession')
  expect(code).not.toContain('class DebugSession')
  expect(code.includes('class Recorder')).toBe(false)
  expect(code).not.toContain('state.get')
  expect(code).not.toContain('presets.apply')
  expect(outputs.some((item) => item.fileName.includes('debug'))).toBe(false)
})

it('never bundles the debug overlay with the runtime', async () => {
  const { code } = await productionCode('../../runtime/src/index.ts')
  expect(code).toContain('startGame')
  expect(code).not.toContain('attachDevtools')
  expect(code).not.toContain('hoshi-devtools')
})

async function builtFixture(configure?: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'hoshi-build-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await cp(
    fileURLToPath(new URL('../../project/src/__fixtures__/projects/01-galgame', import.meta.url)),
    root,
    { recursive: true },
  )
  await symlink(
    fileURLToPath(new URL('../../project/node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
  )
  await mkdir(path.join(root, 'assets/bg'), { recursive: true })
  await writeFile(path.join(root, 'assets/bg/room #.png'), 'image')
  await writeFile(path.join(root, 'assets/bg/room #.jpg'), 'alternate')
  await mkdir(path.join(root, 'theme'))
  await writeFile(path.join(root, 'theme/story.css'), ':root { --story-color: gold; }')
  await writeFile(path.join(root, 'scripts/main.hoshi'), '# start\n@scene black\n@end\n')
  await configure?.(root)
  const result = await buildGame(root, { warn: () => {} })
  expect(result.diagnostics).toEqual([])
  if (!result.output) throw new Error('Missing static site')
  return { root, ...result.output }
}

it('builds a relocatable themed game, omits development modules and replaces marked output', async () => {
  const { root, dir, files, bytes } = await builtFixture()
  const html = await readFile(path.join(dir, 'index.html'), 'utf8')
  expect(html).toContain('放学后的雨')
  const js = /src="(\.\/static\/[^"]+-[\w-]+\.js)"/.exec(html)?.[1]
  const css = /href="(\.\/static\/[^"]+-[\w-]+\.css)"/.exec(html)?.[1]
  if (!js || !css) throw new Error(`Missing relative, hashed entry or stylesheet: ${html}`)
  const modules = await readdir(path.join(dir, 'static'))
  const code = (
    await Promise.all(
      modules
        .filter((file) => file.endsWith('.js'))
        .map((file) => readFile(path.join(dir, 'static', file), 'utf8')),
    )
  ).join('\n')
  expect(code).toContain('./assets/bg/room%20%23.png')
  for (const marker of [
    'attachDevtools',
    'hoshi-devtools',
    'presets.apply',
    '/hoshi/debug',
    'Debug server disconnected',
    'hoshi:reloaded',
    '@vite/client',
  ])
    expect(code.includes(marker), marker).toBe(false)
  // Pixi also has renderer.state.getColorTargets; match the protocol method literal.
  expect(/['"`]state\.get['"`]/.test(code)).toBe(false)
  expect(modules.some((file) => file.includes('debug'))).toBe(false)
  expect(await readFile(path.join(dir, css), 'utf8')).toContain('--story-color')
  expect(await readFile(path.join(dir, 'assets/bg/room #.jpg'), 'utf8')).toBe('alternate')
  expect(await readFile(path.join(dir, '.hoshi-build'), 'utf8')).toBe('')
  const entries = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) =>
    entry.isFile(),
  )
  expect(files).toBe(entries.length)
  let size = 0
  for (const entry of entries) size += (await stat(path.join(entry.parentPath, entry.name))).size
  expect(bytes).toBe(size)
  await writeFile(path.join(dir, 'stale.txt'), 'old')
  expect((await buildGame(root, { frozen: true, warn: () => {} })).output?.dir).toBe(dir)
  expect(await readdir(dir)).not.toContain('stale.txt')
})

it('executes a script command from a production-bundled single-file plugin', async () => {
  const { root } = await builtFixture(async (root) => {
    await mkdir(path.join(root, 'plugins'))
    await writeFile(
      path.join(root, 'plugins/score.ts'),
      `
    import { definePlugin } from '@hoshigraph/plugin-sdk'
    export default definePlugin({id:'score', setup(api) {
      api.command('award', {run(ctx) {
        ctx.update('vars', vars => { vars.points = 7 })
        return ctx.done()
      }})
    }})`,
    )
    await writeFile(
      path.join(root, 'scripts/main.hoshi'),
      '@state\n  points = 0\n# start\n@score.award\n@end win\n',
    )
  })
  const generated = await generateBundle(root, { write: false })
  if (!generated.code) throw new Error('Missing generated game')
  const entry = path.join(root, 'game.mjs')
  await writeFile(entry, generated.code)
  const { outputs } = await productionCode(entry)
  const chunk = outputs.find((item) => item.type === 'chunk' && item.isEntry)
  if (chunk?.type !== 'chunk') throw new Error('Missing production game module')
  const file = path.join(root, 'bundled.mjs')
  await writeFile(file, chunk.code)
  const game: GameBundle = (await import(file)).default
  const host = createPluginHost()
  for (const { definition, meta } of game.plugins)
    expect(host.register(definition, meta)).toMatchObject({ ok: true, issues: [] })
  const { commands, functions, slices } = host.runtime()
  const vm = Vm.start({ ...game, commands, functions, slices, seed: 0 })
  expect(vm.status).toBe('ended')
  expect(vm.state.vars.points).toBe(7)
})

it('serves the exported index and game asset under /games/demo/', async (ctx) => {
  const { dir } = await builtFixture()
  const prefix = '/games/demo/'
  const server = createServer(async (req, res) => {
    const url = req.url ?? ''
    if (!url.startsWith(prefix)) {
      res.writeHead(404).end()
      return
    }
    try {
      const file = path.resolve(dir, decodeURIComponent(url.slice(prefix.length)) || 'index.html')
      if (!isInside(dir, file)) {
        res.writeHead(404).end()
        return
      }
      res.end(await readFile(file))
    } catch {
      res.writeHead(404).end()
    }
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject).listen(0, '127.0.0.1', resolve)
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM')
      return ctx.skip('Sandbox denies loopback listen')
    throw error
  }
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing port')
  const base = `http://127.0.0.1:${address.port}${prefix}`
  const html = await fetch(base).then((response) => response.text())
  const entry = /src="([^"]+\.js)"/.exec(html)?.[1]
  if (!entry) throw new Error('Missing entry script')
  expect((await fetch(new URL(entry, base))).ok).toBe(true)
  expect(await fetch(new URL('./assets/bg/room%20%23.png', base)).then((r) => r.text())).toBe(
    'image',
  )
})
