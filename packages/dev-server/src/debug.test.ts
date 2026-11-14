import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { createDebugBridge } from './debug'

async function bridge() {
  const root = await mkdtemp(path.join(tmpdir(), 'hoshi-debug-'))
  const server = await createDebugBridge(root)
  onTestFinished(async () => {
    await server.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, server }
}
async function connect(url: string) {
  const socket = new WebSocket(url)
  const queued: Record<string, unknown>[] = []
  const waiters: ((value: Record<string, unknown>) => void)[] = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as Record<string, unknown>
    const waiter = waiters.shift()
    if (waiter) waiter(message)
    else queued.push(message)
  })
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  onTestFinished(() => socket.close())
  return {
    socket,
    send(value: unknown) {
      socket.send(JSON.stringify(value))
    },
    next(): Promise<Record<string, unknown>> {
      const message = queued.shift()
      return message ? Promise.resolve(message) : new Promise((resolve) => waiters.push(resolve))
    },
  }
}
it('writes discovery, binds loopback and rejects absent or incorrect tokens', async () => {
  const { root, server } = await bridge()
  const discovery = JSON.parse(await readFile(path.join(root, '.hoshi/debug.json'), 'utf8'))
  expect(discovery).toEqual({ url: server.url, token: server.token })
  expect(server.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/hoshi\/debug$/)
  for (const suffix of ['', '?token=wrong']) {
    const socket = new WebSocket(`${server.url}${suffix}`)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('error', () => resolve(), { once: true })
      socket.addEventListener('open', () => reject(new Error('Unauthorized connection accepted')), {
        once: true,
      })
    })
  }
})
it('relays colliding request ids, errors, notifications and selects the latest page', async () => {
  const { server } = await bridge()
  const url = `${server.url}?token=${server.token}`
  const client = await connect(url)
  client.send({ jsonrpc: '2.0', id: 1, method: 'state.get' })
  expect(await client.next()).toMatchObject({ id: 1, error: { code: -32000 } })
  const first = await connect(`${url}&role=page`)
  const page = await connect(`${url}&role=page`)
  const other = await connect(url)
  client.send({ jsonrpc: '2.0', id: 7, method: 'state.get', params: {} })
  other.send({ jsonrpc: '2.0', id: 7, method: 'missing', params: {} })
  const a = await page.next(),
    b = await page.next()
  expect(a.id).not.toEqual(b.id)
  for (const request of [a, b])
    page.send(
      request.method === 'state.get'
        ? { jsonrpc: '2.0', id: request.id, result: { vars: { score: 2 } } }
        : { jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } },
    )
  expect(await client.next()).toEqual({ jsonrpc: '2.0', id: 7, result: { vars: { score: 2 } } })
  expect(await other.next()).toMatchObject({ id: 7, error: { code: -32601 } })
  page.send({ jsonrpc: '2.0', method: 'reloaded', params: { how: 'exact', assets: ['bg'] } })
  expect(await client.next()).toMatchObject({ method: 'reloaded', params: { assets: ['bg'] } })
  expect(await other.next()).toMatchObject({ method: 'reloaded' })
  expect(first.socket.readyState).not.toBe(WebSocket.OPEN)
  client.send({ jsonrpc: '2.0', id: 8, method: 'state.get' })
  await page.next()
  page.socket.close()
  expect(await client.next()).toMatchObject({ id: 8, error: { code: -32000 } })
})
it('handles JSON-RPC parse/shape errors and page-only preset filesystem requests', async () => {
  const { root, server } = await bridge()
  const page = await connect(`${server.url}?token=${server.token}&role=page`)
  page.socket.send('{')
  expect(await page.next()).toMatchObject({ id: null, error: { code: -32700 } })
  page.send({ method: 'state.get' })
  expect(await page.next()).toMatchObject({ error: { code: -32600 } })
  const preset = { from: 'start', vars: { score: 5 }, slices: {}, persistent: {} }
  page.send({
    jsonrpc: '2.0',
    id: 'save',
    method: 'presets.write',
    params: { name: 'route', preset },
  })
  expect(await page.next()).toEqual({ jsonrpc: '2.0', id: 'save', result: null })
  expect(await readFile(path.join(root, '.hoshi/presets/route.yaml'), 'utf8')).toContain('score: 5')
  page.send({ jsonrpc: '2.0', id: 1, method: 'presets.list', params: {} })
  expect(await page.next()).toMatchObject({ result: ['route'] })
  page.send({ jsonrpc: '2.0', id: 2, method: 'presets.read', params: { name: 'route' } })
  expect(await page.next()).toMatchObject({ result: preset })
  page.send({ jsonrpc: '2.0', id: 3, method: 'presets.read', params: { name: '../escape' } })
  expect(await page.next()).toMatchObject({ error: { code: -32602 } })
})
it('removes discovery on close', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'hoshi-debug-close-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const server = await createDebugBridge(root)
  await server.close()
  await expect(readFile(path.join(root, '.hoshi/debug.json'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
})
