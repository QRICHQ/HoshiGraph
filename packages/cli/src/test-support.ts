import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { onTestFinished } from 'vitest'
import type { IO } from './io'
import { main } from './main'

const vn = '@hoshigraph/plugin-std-vn'
const plugin = fileURLToPath(new URL('../../../plugins/std-vn/', import.meta.url))

export async function project(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'hoshigraph-cli-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'node_modules/@hoshigraph'), { recursive: true })
  await symlink(plugin, path.join(root, 'node_modules', vn))
  const config = `export default { plugins: ['${vn}'] }\n`
  for (const [file, text] of Object.entries({ 'hoshi.config.ts': config, ...files }))
    await write(root, file, text)
  return root
}
export async function write(root: string, file: string, text: string | Uint8Array): Promise<void> {
  const target = path.join(root, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, text)
}
export function read(root: string, file: string): Promise<string> {
  return readFile(path.join(root, file), 'utf8')
}

/** Runs main() with captured streams; answers are fed as stdin lines. */
export async function hoshi(
  cwd: string,
  argv: string[],
  answers?: string[],
  installer?: Pick<IO, 'install' | 'userAgent'>,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdin = Object.assign(new PassThrough(), { isTTY: answers !== undefined })
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const out: string[] = []
  const err: string[] = []
  stdout.on('data', (chunk) => out.push(String(chunk)))
  stderr.on('data', (chunk) => err.push(String(chunk)))
  stdin.end(answers?.map((line) => `${line}\n`).join('') ?? '')
  const code = await main(argv, {
    cwd,
    stdin,
    stdout,
    stderr,
    install: () => {
      throw new Error('Unexpected install')
    },
    ...installer,
  })
  return { code, stdout: out.join(''), stderr: err.join('') }
}
export function json(output: { stdout: string }): Record<string, unknown> {
  return JSON.parse(output.stdout) as Record<string, unknown>
}
