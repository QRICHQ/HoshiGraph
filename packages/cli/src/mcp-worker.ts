import { processIO } from './io'
import { projectTools } from './mcp/tools'

process.once('message', async ({ name, args }: { name: string; args: unknown }) => {
  let result: Record<string, unknown>
  try {
    const tool = projectTools.get(name)
    if (!tool) throw new Error(`Unknown tool: ${name}`)
    result = await tool.execute(processIO(), args)
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  process.send?.(result)
})
