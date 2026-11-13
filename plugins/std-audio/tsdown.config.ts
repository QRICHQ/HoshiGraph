import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { runtime: 'src/index.ts' },
  platform: 'neutral',
  dts: true,
})
