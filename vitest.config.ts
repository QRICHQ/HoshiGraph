/** Workspace source resolution and recursive test discovery. */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // Resolve workspace packages from source so tests do not require a prior build.
    conditions: ['@hoshigraph/source'],
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'plugins/*/src/**/*.test.ts'],
  },
})
