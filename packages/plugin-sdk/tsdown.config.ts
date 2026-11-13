/** Build configuration for this workspace package. */
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/testing/index.ts'],
  platform: 'neutral',
  dts: true,
})
