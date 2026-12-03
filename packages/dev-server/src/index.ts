import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CaptureReport } from '@hoshigraph/core'
import { createServer, type Plugin, searchForWorkspaceRoot } from 'vite'
import { diagnosticText, type GeneratedBundle, generateBundle, isInside } from './bundle'
import { capture, launchBrowser } from './capture'
import { createDebugBridge } from './debug'
import { captureEntry, developmentEntry, escapeHtml, htmlShell, themeImports } from './entry'

export { scanAssets } from './assets'
export { buildGame, OutputDirectoryError } from './build'
export { type BundleDiagnostic, type GeneratedBundle, generateBundle } from './bundle'
export interface DevServerOptions {
  root: string
  port?: number
  host?: string | boolean
}
export interface DevServer {
  url: string
  close(): Promise<void>
}
const GAME = 'virtual:hoshi/game',
  ENTRY = 'virtual:hoshi/entry'
export async function createDevServer(options: DevServerOptions): Promise<DevServer> {
  return serve(options, false)
}
export function createCaptureServer(options: {
  root: string
}): Promise<DevServer & { diagnostics: GeneratedBundle['diagnostics'] }> {
  return serve({ ...options, port: 0 }, true)
}
async function serve(options: DevServerOptions, capture: boolean) {
  const workspace = searchForWorkspaceRoot(fileURLToPath(new URL('..', import.meta.url)))
  const warnings = new Set<string>()
  const warn = (message: string): void => {
    const key = message.split(':')[0] ?? message
    if (!warnings.has(key)) {
      warnings.add(key)
      console.warn(message)
    }
  }
  const codeFiles = new Set<string>()
  const changedFiles = new Set<string>()
  let loadModule: ((file: string) => Promise<Record<string, unknown>>) | undefined
  async function compile(
    root: string,
    title = 'HoshiGraph',
    syncAgents = false,
  ): Promise<GeneratedBundle> {
    try {
      return await generateBundle(root, {
        workspace,
        warn,
        fresh: true,
        loadModule,
        syncAgents,
        write: !capture,
      })
    } catch (error) {
      return {
        root,
        title,
        plugins: [],
        diagnostics: [
          {
            code: 'HS5401',
            severity: 'error',
            message: `Development bundle failed: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
      }
    }
  }
  let bundle = await compile(path.resolve(options.root))
  let latest = bundle
  const root = bundle.root
  const debug = capture ? null : await createDebugBridge(root)
  let closed = false,
    pending: Promise<void> = Promise.resolve(),
    timer: ReturnType<typeof setTimeout> | undefined
  const html = (game: GeneratedBundle): string =>
    htmlShell(
      game.title,
      game.code
        ? '<div id="game"></div><script type="module" src="/@id/virtual:hoshi/entry"></script>'
        : `<pre style="white-space:pre-wrap;padding:24px">${escapeHtml(game.diagnostics.map(diagnosticText).join('\n') || 'Project compilation failed')}</pre>`,
    )
  const affectsAgents = (file: string): boolean => {
    const relative = path.relative(root, file).split(path.sep).join('/')
    return (
      relative === 'hoshi.config.ts' ||
      codeFiles.has(file) ||
      bundle.plugins.some((plugin) => isInside(plugin.dir, file)) ||
      /^(characters|logic|plugins)\//.test(relative)
    )
  }
  const relevant = (file: string): boolean => {
    const relative = path.relative(root, file).split(path.sep).join('/')
    return (
      affectsAgents(file) ||
      // Creating or removing the folder itself turns the asset-name check on or off.
      relative === 'assets' ||
      (/^(scripts|data|assets)\//.test(relative) &&
        !relative.endsWith('.lock') &&
        !path.basename(relative).startsWith('.'))
    )
  }
  const plugin: Plugin = {
    name: 'hoshigraph',
    async resolveId(id, importer) {
      if (id === GAME || id === ENTRY) return `\0${id}`
      // The virtual entry belongs to this package even when the game has no runtime dependency.
      if (
        (importer === `\0${GAME}` && id === '@hoshigraph/plugin-sdk') ||
        id === '@hoshigraph/runtime' ||
        id === '@hoshigraph/devtools' ||
        id === '@hoshigraph/ui-kit/default.css'
      )
        return this.resolve(id, fileURLToPath(import.meta.url), { skipSelf: true })
    },
    async load(id) {
      if (id === `\0${GAME}`) {
        if (!bundle.code)
          throw new Error(
            bundle.diagnostics.map(diagnosticText).join('\n') || 'Project compilation failed',
          )
        return bundle.code
      }
      if (id === `\0${ENTRY}`) {
        // Plain CSS imports: Vite hot-swaps an edited theme file without reloading the game.
        const themes = await themeImports(root)
        return debug ? developmentEntry(themes, debug, root) : captureEntry(themes)
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = req.url?.split('?')[0] ?? '/'
        if (pathname === '/' || pathname === '/index.html') {
          try {
            const page = capture
              ? html(latest)
              : await server.transformIndexHtml(req.url ?? '/', html(latest))
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(page)
          } catch (error) {
            next(error)
          }
          return
        }
        if (!pathname.startsWith('/assets/')) {
          next()
          return
        }
        try {
          const assets = await realpath(path.join(root, 'assets'))
          const file = await realpath(
            path.resolve(assets, decodeURIComponent(pathname.slice('/assets/'.length))),
          )
          if (!isInside(assets, file) || !(await stat(file)).isFile()) {
            res.statusCode = 404
            res.end()
            return
          }
          const mime: Record<string, string> = {
            '.avif': 'image/avif',
            '.webp': 'image/webp',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.ogg': 'audio/ogg',
            '.mp3': 'audio/mpeg',
            '.m4a': 'audio/mp4',
          }
          res.setHeader(
            'Content-Type',
            mime[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
          )
          res.setHeader('Cache-Control', 'no-store')
          createReadStream(file).on('error', next).pipe(res)
        } catch {
          res.statusCode = 404
          res.end()
        }
      })
      if (capture) return
      server.watcher.add([
        path.join(root, 'hoshi.config.ts'),
        ...bundle.plugins.map((plugin) => plugin.dir),
        ...['scripts', 'characters', 'data', 'assets', 'logic', 'plugins'].map((dir) =>
          path.join(root, dir),
        ),
      ])
      const changed = (_event: string, file: string): void => {
        if (!relevant(file) || closed) return
        changedFiles.add(file)
        clearTimeout(timer)
        timer = setTimeout(() => {
          pending = pending
            .then(async () => {
              if (closed || !changedFiles.size) return
              server.environments.ssr?.moduleGraph.invalidateAll()
              const files = [...changedFiles]
              changedFiles.clear()
              latest = await compile(root, bundle.title, files.some(affectsAgents))
              server.ws.send({
                type: 'custom',
                event: 'hoshi:diagnostics',
                data: latest.diagnostics,
              })
              if (!latest.code) {
                for (const file of files) changedFiles.add(file)
                return
              }
              const initiallyBroken = !bundle.code
              bundle = latest
              server.watcher.add(bundle.plugins.map((plugin) => plugin.dir))
              const graph = server.environments.client?.moduleGraph
              const stamp = Date.now()
              for (const file of files) {
                for (const module of graph?.getModulesByFile(file) ?? [])
                  graph?.invalidateModule(module, new Set(), stamp, true)
              }
              const game = graph?.getModuleById(`\0${GAME}`)
              if (game) await server.environments.client?.reloadModule(game)
              else if (initiallyBroken) server.ws.send({ type: 'full-reload' })
            })
            .catch((error: unknown) => {
              server.ws.send({
                type: 'custom',
                event: 'hoshi:diagnostics',
                data: [
                  {
                    code: 'HS5401',
                    severity: 'error',
                    message: `Development update failed: ${error instanceof Error ? error.message : String(error)}`,
                  },
                ],
              })
            })
        }, 50)
      }
      server.watcher.add(path.join(root, 'theme'))
      // Adding or removing a theme file changes the entry's import list; edits are plain CSS HMR.
      const themeListChanged = (event: string, file: string): void => {
        if (closed || (event !== 'add' && event !== 'unlink')) return
        if (
          path
            .relative(root, file)
            .split(path.sep)
            .join('/')
            .match(/^theme\/[^/]+\.css$/)
        ) {
          for (const environment of Object.values(server.environments))
            environment.moduleGraph.invalidateAll()
          server.ws.send({ type: 'full-reload' })
        }
      }
      server.watcher.on('all', changed)
      server.watcher.on('all', themeListChanged)
      server.httpServer?.once('close', () => {
        server.watcher.off('all', changed)
        server.watcher.off('all', themeListChanged)
      })
    },
    hotUpdate(ctx) {
      const relative = path.relative(root, ctx.file).split(path.sep).join('/')
      if (affectsAgents(ctx.file) || /^(scripts|data|assets)\//.test(relative)) return []
    },
  }
  const server = await createServer({
    logLevel: capture ? 'error' : undefined,
    configFile: false,
    oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
    root,
    publicDir: false,
    plugins: [plugin],
    resolve: { conditions: ['@hoshigraph/source', 'module', 'browser', 'development'] },
    // Engine packages are inlined so workspace sources resolve through `@hoshigraph/source` and
    // edits reach the module graph. Other dependencies load natively: the SSR module runner
    // cannot evaluate CommonJS (React, Howler) that project plugins import while registering.
    ssr: { noExternal: [/^@hoshigraph\//] },
    server: {
      hmr: capture ? false : undefined,
      port: options.port ?? 5173,
      host: options.host ?? 'localhost',
      fs: { allow: [root, workspace] },
      // `hoshi build` stages next to its output and writes `dist/` by default; its index.html
      // must not reload a game being played in development.
      watch: {
        ignored: ['**/.hoshi-build-*/**', path.join(root, 'dist/**'), path.join(root, 'AGENTS.md')],
      },
    },
  }).catch(async (error: unknown) => {
    await debug?.close()
    throw error
  })
  loadModule = async (file) => {
    const module = await realpath(file)
    const result = await server.ssrLoadModule(module)
    const graph = server.environments.ssr?.moduleGraph
    const visited = new Set<string>()
    const collect = (id: string): void => {
      if (visited.has(id)) return
      visited.add(id)
      const node = graph?.getModuleById(id)
      if (node?.file) codeFiles.add(node.file)
      for (const child of node?.importedModules ?? []) if (child.id) collect(child.id)
    }
    codeFiles.add(file)
    collect(module)
    return result
  }
  try {
    // Populate the SSR dependency graph before the first edit, including config/logic imports.
    const compiled = await compile(root, bundle.title)
    latest = compiled
    if (compiled.code) bundle = compiled
    await server.listen()
  } catch (error) {
    await server.close()
    await debug?.close()
    throw error
  }
  const url = server.resolvedUrls?.local[0] ?? server.resolvedUrls?.network[0]
  if (!url) {
    await server.close()
    await debug?.close()
    throw new Error('Development server has no listening URL')
  }
  return {
    url,
    diagnostics: latest.diagnostics,
    async close() {
      closed = true
      clearTimeout(timer)
      await pending
      await server.close()
      await debug?.close()
    },
  }
}

export { capture, launchBrowser, launchBrowserServer } from './capture'

/** Capture one frame and retain capture diagnostics even when resource cleanup fails. */
export async function captureFrame({
  root,
  browserEndpoint,
  ...request
}: Omit<Parameters<typeof capture>[1], 'url'> & {
  root: string
  browserEndpoint?: () => Promise<string>
}): Promise<{
  slots: CaptureReport['slots'] | null
  png?: Buffer
  diagnostics: GeneratedBundle['diagnostics']
}> {
  const diagnostics: GeneratedBundle['diagnostics'] = []
  let slots: CaptureReport['slots'] | null = null
  let png: Buffer | undefined
  try {
    const browser = await launchBrowser(await browserEndpoint?.())
    try {
      const server = await createCaptureServer({ root })
      try {
        diagnostics.push(...server.diagnostics.filter((d) => d.severity === 'error'))
        if (!diagnostics.length) {
          const captured = await capture(browser, { ...request, url: server.url })
          diagnostics.push(...captured.diagnostics)
          slots = captured.slots
          png = captured.png
        }
      } finally {
        await server.close()
      }
    } finally {
      await browser.close()
    }
  } catch (error) {
    diagnostics.push({
      code: 'HS5402',
      severity: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
  return { slots, png, diagnostics }
}
