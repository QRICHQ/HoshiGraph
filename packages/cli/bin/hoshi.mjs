#!/usr/bin/env node
// A committed entry point, so package managers can link `hoshi` before the first build.
import { existsSync } from 'node:fs'

const entry = new URL('../dist/index.mjs', import.meta.url)
if (!existsSync(entry)) {
  console.error('hoshi: the CLI is not built yet. Run `pnpm build` at the repository root.')
  process.exit(1)
}
await import(entry.href)
