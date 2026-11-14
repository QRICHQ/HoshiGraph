import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, type Plugin, searchForWorkspaceRoot } from 'vite'
import { diagnosticText, type GeneratedBundle, generateBundle, isInside } from './bundle'

export { scanAssets } from './assets'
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
const escaped = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

export async function createDevServer(options: DevServerOptions): Promise<DevServer> {
  const workspace = searchForWorkspaceRoot(fileURLToPath(new URL('..', import.meta.url)))
  const warnings = new Set<string>()
  const warn = (message: string): void => {
    const key = message.split(':')[0] ?? message
    if (!warnings.has(key)) {
      warnings.add(key)
      console.warn(message)
    }
  }
  async function compile(root: string, title = 'HoshiGraph'): Promise<GeneratedBundle> {
    try {
      return await generateBundle(root, { workspace, warn, fresh: true })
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
  const root = bundle.root
  let closed = false,
    pending: Promise<void> = Promise.resolve(),
    timer: ReturnType<typeof setTimeout> | undefined
  const html = (game: GeneratedBundle): string =>
    `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escaped(game.title)}</title><style>html,body,#game{width:100%;height:100%;margin:0}body{background:#111;color:white}pre{white-space:pre-wrap;padding:24px}</style></head><body>${game.code ? '<div id="game"></div><script type="module" src="/@id/virtual:hoshi/entry"></script>' : `<pre>${escaped(game.diagnostics.map(diagnosticText).join('\n') || 'Project compilation failed')}</pre>`}</body></html>`
  const plugin: Plugin = {
    name: 'hoshigraph',
    async resolveId(id) {
      if (id === GAME || id === ENTRY) return `\0${id}`
      // The virtual entry belongs to this package even when the game has no runtime dependency.
      if (id === '@hoshigraph/runtime' || id === '@hoshigraph/ui-kit/default.css')
        return this.resolve(id, fileURLToPath(import.meta.url), { skipSelf: true })
    },
    load(id) {
      if (id === `\0${GAME}`) {
        if (!bundle.code)
          throw new Error(
            bundle.diagnostics.map(diagnosticText).join('\n') || 'Project compilation failed',
          )
        return bundle.code
      }
      if (id === `\0${ENTRY}`)
        return `import '@hoshigraph/ui-kit/default.css'; import { startGame } from '@hoshigraph/runtime'; import game from '${GAME}'; startGame({ element: document.getElementById('game'), game, dev: true }).catch(error => { const panel = document.createElement('pre'); panel.textContent = error.stack || String(error); document.getElementById('game').replaceChildren(panel); });`
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = req.url?.split('?')[0] ?? '/'
        if (pathname === '/' || pathname === '/index.html') {
          try {
            const page = await server.transformIndexHtml(req.url ?? '/', html(bundle))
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
          createReadStream(file).on('error', next).pipe(res)
        } catch {
          res.statusCode = 404
          res.end()
        }
      })
      const relevant = (file: string): boolean => {
        const relative = path.relative(root, file).split(path.sep).join('/')
        return (
          relative === 'hoshi.config.ts' ||
          (/^(scripts|characters|data|assets)\//.test(relative) &&
            !relative.endsWith('.lock') &&
            !path.basename(relative).startsWith('.'))
        )
      }
      server.watcher.add([
        path.join(root, 'hoshi.config.ts'),
        ...['scripts', 'characters', 'data', 'assets'].map((dir) => path.join(root, dir)),
      ])
      const changed = (_event: string, file: string): void => {
        if (!relevant(file) || closed) return
        clearTimeout(timer)
        timer = setTimeout(() => {
          pending = pending.then(async () => {
            if (closed) return
            bundle = await compile(root, bundle.title)
            for (const environment of Object.values(server.environments))
              environment.moduleGraph.invalidateAll()
            server.ws.send({ type: 'full-reload' })
          })
        }, 50)
      }
      server.watcher.on('all', changed)
      server.httpServer?.once('close', () => server.watcher.off('all', changed))
    },
    hotUpdate(ctx) {
      const relative = path.relative(root, ctx.file).split(path.sep).join('/')
      if (relative === 'hoshi.config.ts' || /^(scripts|characters|data|assets)\//.test(relative))
        return []
    },
  }
  const server = await createServer({
    configFile: false,
    root,
    publicDir: false,
    plugins: [plugin],
    resolve: { conditions: ['@hoshigraph/source', 'module', 'browser', 'development'] },
    server: {
      port: options.port ?? 5173,
      host: options.host ?? 'localhost',
      fs: { allow: [root, workspace] },
    },
  })
  try {
    await server.listen()
  } catch (error) {
    await server.close()
    throw error
  }
  const url = server.resolvedUrls?.local[0] ?? server.resolvedUrls?.network[0]
  if (!url) {
    await server.close()
    throw new Error('Development server has no listening URL')
  }
  return {
    url,
    async close() {
      closed = true
      clearTimeout(timer)
      await pending
      await server.close()
    },
  }
}
