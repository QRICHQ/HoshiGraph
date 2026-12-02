import { fork } from 'node:child_process'
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { launchBrowserServer } from '@hoshigraph/dev-server'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ContentBlockSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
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
    const { extraContent, ...json } = output
    const extra = extraContent === undefined ? [] : ContentBlockSchema.array().parse(extraContent)
    return {
      content: [{ type: 'text', text: JSON.stringify(json) }, ...extra],
      structuredContent: json,
      ...(failed || 'error' in output ? { isError: true } : {}),
    }
  })
  return server
}

// Each call has a fresh Node module graph, including transitive ESM and CommonJS imports.
// Only IPC carries results. Even direct writes to fd 1 in project code go to stderr.
export async function serveMcp(cwd: string): Promise<number> {
  let browser: ReturnType<typeof launchBrowserServer> | undefined
  let idle: NodeJS.Timeout | undefined
  let active = 0
  function closeBrowser() {
    clearTimeout(idle)
    const closing = browser
    browser = undefined
    void closing?.then((server) => server.close()).catch(() => {})
  }
  function endpoint() {
    if (!browser) {
      browser = launchBrowserServer()
      const launching = browser
      launching
        .then((server) =>
          server.once('close', () => {
            if (browser === launching) browser = undefined
          }),
        )
        .catch(() => {
          if (browser === launching) browser = undefined
        })
    }
    return browser.then((server) => server.wsEndpoint())
  }
  const server = createMcpServer(async (name, args) => {
    const visual = name === 'layout' || name === 'screenshot'
    if (visual) {
      clearTimeout(idle)
      active++
    }
    try {
      return await new Promise<Record<string, unknown>>((resolve, reject) => {
        const child = fork(new URL('./mcp-worker.mjs', import.meta.url), [], {
          cwd,
          stdio: ['ignore', 2, 2, 'ipc'],
        })
        child.once('error', reject)
        child.once('exit', (code, signal) =>
          reject(new Error(`Tool worker exited before returning a result (${signal ?? code})`)),
        )
        child.on('message', async (result: Record<string, unknown>) => {
          if (result.requestBrowser && visual) {
            try {
              child.send({ endpoint: await endpoint() })
            } catch (error) {
              if (child.connected) child.send({ error: String(error) })
            }
            return
          }
          resolve(result)
          child.kill()
        })
        child.send({ name, args }, (error) => {
          if (error) reject(error)
        })
      })
    } finally {
      if (visual && --active === 0 && browser) idle = setTimeout(closeBrowser, 300_000).unref()
    }
  })
  server.onclose = closeBrowser
  process.once('beforeExit', closeBrowser)
  await server.connect(new StdioServerTransport())
  process.stdin.once('end', closeBrowser)
  return 0
}
