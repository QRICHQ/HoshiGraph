import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { validatePreset } from '@hoshigraph/core'
import { parsePreset, serializePreset } from '@hoshigraph/project'
import { type Socket, sockets } from './socket'

export interface DebugBridge {
  url: string
  token: string
  close(): Promise<void>
}
type Id = number | string | null
const error = (id: Id, code: number, message: string) => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
})
const send = (socket: Socket, value: unknown): void => {
  if (socket.readyState === 1) socket.send(JSON.stringify(value))
}

export async function createDebugBridge(root: string): Promise<DebugBridge> {
  const token = randomBytes(32).toString('hex')
  const directory = path.join(root, '.hoshi')
  const presetDirectory = path.join(directory, 'presets')
  const server = createServer((_request, response) => {
    response.writeHead(404).end()
  })
  let page: Socket | undefined
  let sequence = 0
  const clients = new Set<Socket>()
  const pending = new Map<
    number,
    { socket: Socket; id: Id; timer: ReturnType<typeof setTimeout> }
  >()
  function failPending(message: string): void {
    for (const item of pending.values()) {
      clearTimeout(item.timer)
      send(item.socket, error(item.id, -32000, message))
    }
    pending.clear()
  }
  function presetPath(name: unknown): string {
    if (typeof name !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(name))
      throw new TypeError('Preset name must contain only letters, numbers, underscores or hyphens')
    return path.join(presetDirectory, `${name}.yaml`)
  }
  async function presets(method: string, params: unknown): Promise<unknown> {
    if (!params || typeof params !== 'object' || Array.isArray(params))
      throw new TypeError('Expected object parameters')
    const args = params as Record<string, unknown>
    if (method === 'presets.list') {
      try {
        return (await readdir(presetDirectory))
          .filter((name) => name.endsWith('.yaml'))
          .map((name) => name.slice(0, -5))
          .sort()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
    }
    const file = presetPath(args.name)
    if (method === 'presets.read') return parsePreset(await readFile(file, 'utf8'))
    if (method === 'presets.write') {
      validatePreset(args.preset)
      await mkdir(presetDirectory, { recursive: true })
      const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`
      try {
        await writeFile(temporary, serializePreset(args.preset))
        await rename(temporary, file)
      } finally {
        await rm(temporary, { force: true })
      }
      return null
    }
    throw new TypeError(`Unknown preset operation: ${method}`)
  }
  const wss = sockets(
    server,
    (request) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      return url.pathname === '/hoshi/debug' && url.searchParams.get('token') === token
    },
    (socket, request) => {
      const role = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('role')
      if (role === 'page') {
        failPending('The active page was replaced')
        page?.close()
        page = socket
      } else clients.add(socket)
      socket.on('error', () => {})
      socket.on('close', () => {
        clients.delete(socket)
        if (page === socket) {
          page = undefined
          failPending('The active page disconnected')
        }
        for (const [id, item] of pending)
          if (item.socket === socket) {
            clearTimeout(item.timer)
            pending.delete(id)
          }
      })
      socket.on('message', async (raw: Buffer) => {
        let value: unknown
        try {
          value = JSON.parse(raw.toString())
        } catch {
          send(socket, error(null, -32700, 'Parse error'))
          return
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          send(socket, error(null, -32600, 'Invalid request'))
          return
        }
        const message = value as Record<string, unknown>
        const id = message.id
        const hasId = Object.hasOwn(message, 'id')
        if (
          message.jsonrpc !== '2.0' ||
          (hasId && id !== null && typeof id !== 'number' && typeof id !== 'string')
        ) {
          send(socket, error(null, -32600, 'Invalid request'))
          return
        }
        if (socket === page && typeof message.method !== 'string') {
          const item = typeof id === 'number' ? pending.get(id) : undefined
          if (item) {
            pending.delete(id as number)
            clearTimeout(item.timer)
            send(item.socket, { ...message, id: item.id })
          }
          return
        }
        if (typeof message.method !== 'string') {
          send(socket, error((id ?? null) as Id, -32600, 'Invalid request'))
          return
        }
        if (socket === page) {
          if (['diagnostic', 'reloaded'].includes(message.method) && !hasId) {
            for (const client of clients) send(client, message)
            return
          }
          try {
            const result = await presets(message.method, message.params ?? {})
            if (hasId) send(socket, { jsonrpc: '2.0', id, result })
          } catch (cause) {
            if (hasId)
              send(
                socket,
                error(id as Id, -32602, cause instanceof Error ? cause.message : String(cause)),
              )
          }
          return
        }
        if (!page) {
          if (hasId) send(socket, error(id as Id, -32000, 'No preview page connected'))
          return
        }
        if (!hasId) {
          send(page, message)
          return
        }
        const relay = ++sequence
        const timer = setTimeout(() => {
          pending.delete(relay)
          send(socket, error(id as Id, -32000, 'Preview request timed out'))
        }, 30_000)
        pending.set(relay, { socket, id: id as Id, timer })
        send(page, { ...message, id: relay })
      })
    },
  )
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Debug server has no TCP address')
  const url = `ws://127.0.0.1:${address.port}/hoshi/debug`
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, 'debug.json'), JSON.stringify({ url, token }), {
      mode: 0o600,
    })
  } catch (error) {
    for (const client of wss.clients) client.terminate()
    wss.close(() => {})
    server.close()
    throw error
  }
  return {
    url,
    token,
    async close() {
      failPending('Debug server closed')
      for (const client of wss.clients) client.terminate()
      await new Promise<void>((resolve) => wss.close(resolve))
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
      // A second server may have taken ownership of this project's discovery file.
      const file = path.join(directory, 'debug.json')
      const saved = await readFile(file, 'utf8').catch(() => '')
      if (saved && (JSON.parse(saved) as { token?: string }).token === token)
        await rm(file, { force: true })
    },
  }
}
