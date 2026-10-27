import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { onTestFinished } from 'vitest'
import { main } from './main'

const vn = '@hoshigraph/fixture-plugin-vn'
/** The stress-sample VN stub supplies say (narration and dialogue) and choice. */
const plugins = fileURLToPath(new URL('../../project/src/__fixtures__/plugins/', import.meta.url))

export async function project(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'hoshigraph-cli-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await cp(path.join(plugins, 'vn'), path.join(root, 'node_modules', vn), { recursive: true })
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
): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdin = Object.assign(new PassThrough(), { isTTY: answers !== undefined })
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const out: string[] = []
  const err: string[] = []
  stdout.on('data', (chunk) => out.push(String(chunk)))
  stderr.on('data', (chunk) => err.push(String(chunk)))
  stdin.end(answers?.map((line) => `${line}\n`).join('') ?? '')
  const code = await main(argv, { cwd, stdin, stdout, stderr })
  return { code, stdout: out.join(''), stderr: err.join('') }
}
export function json(output: { stdout: string }): Record<string, unknown> {
  return JSON.parse(output.stdout) as Record<string, unknown>
}
