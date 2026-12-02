/** Build configuration for this workspace package. */
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/mcp-worker.ts'],
  platform: 'node',
  dts: false,
})
