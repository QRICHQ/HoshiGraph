import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { onTestFinished } from 'vitest'
import type { ProjectLocation } from './types'

export async function tempProject(): Promise<ProjectLocation> {
  const root = await mkdtemp(path.join(tmpdir(), 'hoshigraph-project-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return { root, configPath: path.join(root, 'hoshi.config.ts') }
}
export async function write(root: string, file: string, text: string | Uint8Array): Promise<void> {
  const target = path.join(root, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, text)
}
export async function plugin(
  root: string,
  name: string,
  options: {
    id?: string
    version?: string
    manifest?: Record<string, unknown>
    runtime?: string
    json?: Record<string, unknown>
  } = {},
): Promise<void> {
  const id = options.id ?? name.replace(/^@[^/]+\//, '')
  const manifest = {
    kind: 'plugin',
    id,
    engine: '>=0.0.0',
    ...(options.runtime === undefined ? {} : { runtime: './runtime.js' }),
    ...options.manifest,
  }
  await write(
    root,
    `node_modules/${name}/package.json`,
    JSON.stringify({
      name,
      type: 'module',
      version: options.version ?? '1.0.0',
      hoshigraph: manifest,
      ...options.json,
    }),
  )
  if (options.runtime !== undefined)
    await write(root, `node_modules/${name}/runtime.js`, options.runtime)
}
