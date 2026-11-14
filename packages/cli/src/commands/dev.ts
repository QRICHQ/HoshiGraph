import { spawn } from 'node:child_process'
import { createDevServer } from '@hoshigraph/dev-server'
import { findProject } from '@hoshigraph/project'
import { type IO, UsageError } from '../io'

export interface DevOptions {
  port?: string | number
  host?: boolean
  open?: boolean
}
export async function dev(io: IO, options: DevOptions): Promise<number> {
  const value = options.port === undefined ? undefined : String(options.port)
  if (value !== undefined && (!/^\d+$/.test(value) || Number(value) > 65535))
    throw new UsageError('--port must be an integer from 0 to 65535')
  if (options.host !== undefined && typeof options.host !== 'boolean')
    throw new UsageError('--host does not take a value')
  if (options.open !== undefined && typeof options.open !== 'boolean')
    throw new UsageError('--open does not take a value')
  const located = await findProject(io.cwd)
  if (!located.location) {
    for (const diagnostic of located.diagnostics)
      io.stderr.write(`${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}\n`)
    return 1
  }
  let stop!: () => void
  const stopped = new Promise<void>((resolve) => {
    stop = resolve
  })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const server = await createDevServer({
      root: located.location.root,
      port: value === undefined ? undefined : Number(value),
      host: options.host,
    })
    try {
      io.stdout.write(`HoshiGraph: ${server.url}\n`)
      if (options.open) {
        const command =
          process.platform === 'darwin'
            ? 'open'
            : process.platform === 'win32'
              ? 'rundll32'
              : 'xdg-open'
        const args =
          process.platform === 'win32' ? ['url.dll,FileProtocolHandler', server.url] : [server.url]
        const child = spawn(command, args, { stdio: 'ignore' })
        child.on('error', (error) => io.stderr.write(`Cannot open browser: ${error.message}\n`))
        child.unref()
      }
      await stopped
      return 0
    } finally {
      await server.close()
    }
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}
