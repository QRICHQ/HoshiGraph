import { fork } from 'node:child_process'
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { projectTools } from './tools'

type Execute = (name: string, args: unknown) => Promise<Record<string, unknown>>

export function createMcpServer(execute: Execute): Server {
  const server = new Server(
    { name: 'hoshigraph', version: RUNTIME_VERSION },
    { capabilities: { tools: {} } },
  )
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...projectTools].map(([name, { description, inputSchema }]) => ({
      name,
      description,
      inputSchema,
    })),
  }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    // Diagnostics (ok: false) are a normal result; isError means the tool could not run.
    let output: Record<string, unknown>
    let failed = false
    try {
      if (!projectTools.has(params.name)) throw new Error(`Unknown tool: ${params.name}`)
      output = await execute(params.name, params.arguments ?? {})
    } catch (error) {
      failed = true
      output = { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(output) }],
      structuredContent: output,
      ...(failed || 'error' in output ? { isError: true } : {}),
    }
  })
  return server
}

// Each call has a fresh Node module graph, including transitive ESM and CommonJS imports.
// Only IPC carries results. Even direct writes to fd 1 in project code go to stderr.
export async function serveMcp(cwd: string): Promise<number> {
  const server = createMcpServer(
    (name, args) =>
      new Promise((resolve, reject) => {
        const child = fork(new URL('./mcp-worker.mjs', import.meta.url), [], {
          cwd,
          stdio: ['ignore', 2, 2, 'ipc'],
        })
        child.once('error', reject)
        child.once('exit', (code, signal) =>
          reject(new Error(`Tool worker exited before returning a result (${signal ?? code})`)),
        )
        child.once('message', (result: Record<string, unknown>) => {
          resolve(result)
          child.kill()
        })
        child.send({ name, args }, (error) => {
          if (error) reject(error)
        })
      }),
  )
  await server.connect(new StdioServerTransport())
  return 0
}
