import type { EventEmitter } from 'node:events'
import type { IncomingMessage, Server } from 'node:http'
import { createRequire } from 'node:module'
import type { Duplex } from 'node:stream'

// The transport uses only this small ws surface; browser clients use native WebSocket.
export interface Socket extends EventEmitter {
  readyState: number
  send(data: string): void
  close(): void
  terminate(): void
}
export interface SocketServer extends EventEmitter {
  clients: Set<Socket>
  handleUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    callback: (client: Socket) => void,
  ): void
  close(callback: () => void): void
}
const ws = createRequire(import.meta.url)('ws') as {
  WebSocketServer: new (options: { noServer: boolean; maxPayload: number }) => SocketServer
}
export function sockets(
  server: Server,
  authorize: (request: IncomingMessage) => boolean,
  connect: (socket: Socket, request: IncomingMessage) => void,
): SocketServer {
  const wss = new ws.WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
  server.on('upgrade', (request, socket, head) => {
    if (!authorize(request)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      return
    }
    wss.handleUpgrade(request, socket, head, (client) => connect(client, request))
  })
  return wss
}
