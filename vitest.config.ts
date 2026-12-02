/** Workspace source resolution and recursive test discovery. */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Resolve workspace packages from source so tests never run against a stale build.
  // Since Vite 6, resolve.conditions only covers the client; Vitest runs in the SSR environment.
  ssr: { resolve: { conditions: ['@hoshigraph/source'] } },
  test: {
    include: [
      'packages/*/src/**/*.test.{ts,tsx}',
      'plugins/*/src/**/*.test.{ts,tsx}',
      'examples/*/lib/**/*.test.{ts,tsx}',
    ],
  },
})
