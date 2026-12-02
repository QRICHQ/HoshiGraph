import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import path from 'node:path'
import { agentsSyntax } from '@hoshigraph/project'
import { type IO, type PackageManager, UsageError } from '../io'

import { syncAgents } from './agents'

export function packageManager(agent?: string): PackageManager {
  const name = agent?.split('/')[0]
  return name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : 'npm'
}

/** Saves are keyed by game id, so titles without ASCII letters still need distinct ids. */
function gameId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 214)
    .replace(/^-|-$/g, '')
  return slug || `game-${createHash('sha256').update(title).digest('hex').slice(0, 8)}`
}

export async function copyTemplate(
  source: string,
  target: string,
  title: string,
  id: string,
): Promise<void> {
  for (const entry of await readdir(source, { recursive: true, withFileTypes: true })) {
    const from = path.join(entry.parentPath, entry.name)
    const dir = path.relative(source, entry.parentPath)
    const name = entry.isFile() && entry.name === 'gitignore' ? '.gitignore' : entry.name
    const to = path.join(target, dir, name)
    if (entry.isDirectory()) {
      await mkdir(to, { recursive: true })
    } else if (!dir && entry.name === 'AGENTS.md') {
      const guide = await readFile(from, 'utf8')
      await writeFile(
        to,
        guide.replace('__HOSHI_SYNTAX__', () => agentsSyntax),
        { flag: 'wx' },
      )
    } else if (!dir && entry.name === 'hoshi.config.ts') {
      const config = await readFile(from, 'utf8')
      // Escape controls plus the delimiters used by single-quoted and template literals.
      const escaped = JSON.stringify(title).slice(1, -1).replace(/['`$]/g, '\\$&')
      await writeFile(
        to,
        config.replace(/__TITLE__|__ID__/g, (key) => (key === '__TITLE__' ? escaped : id)),
        { flag: 'wx' },
      )
    } else {
      await copyFile(from, to, constants.COPYFILE_EXCL)
    }
  }
}

export async function newProject(io: IO, dir: string, install: boolean): Promise<number> {
  if (!dir) throw new UsageError('Expected a project directory')
  const target = path.resolve(io.cwd, dir)
  const title = path.basename(target)
  const id = gameId(title)
  const manifest = findPackageJSON('./', import.meta.url)
  if (!manifest) throw new Error('Cannot locate the CLI package')
  const { version } = JSON.parse(await readFile(manifest, 'utf8'))
  try {
    await mkdir(target, { recursive: true })
    if ((await readdir(target)).length) throw new UsageError(`Directory is not empty: ${dir}`)
  } catch (error) {
    if (['EEXIST', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
      throw new UsageError(`Expected a directory: ${dir}`)
    throw error
  }
  await copyTemplate(path.join(path.dirname(manifest), 'templates/default'), target, title, id)
  const packages = [
    'cli',
    'plugin-sdk',
    'ui-kit',
    'plugin-std-vn',
    'plugin-std-stage',
    'plugin-std-audio',
  ]
  const pkg = {
    name: id,
    private: true,
    type: 'module',
    scripts: { dev: 'hoshi dev', build: 'hoshi build', check: 'hoshi check' },
    dependencies: {
      ...Object.fromEntries(packages.map((name) => [`@hoshigraph/${name}`, `^${version}`])),
      react: '^19.3.1',
    },
  }
  await writeFile(path.join(target, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, {
    flag: 'wx',
  })
  const pm = packageManager(io.userAgent)
  const relative = path.relative(io.cwd, target) || '.'
  const cdPath = relative.startsWith('-') ? `./${relative}` : relative
  const apostrophe = process.platform === 'win32' ? "''" : "'\\''"
  const quoted = /^[a-zA-Z0-9_./-]+$/.test(cdPath)
    ? cdPath
    : `'${cdPath.replaceAll("'", apostrophe)}'`
  const cd = `cd ${quoted}`
  if (install) {
    try {
      if (!io.install) throw new Error('Package installer unavailable')
      await io.install(pm, target)
    } catch (error) {
      io.stderr.write(
        `Installation failed: ${error instanceof Error ? error.message : String(error)}\nRun manually:\n  ${cd}\n  ${pm} install\n`,
      )
      return 1
    }
    const report = await syncAgents({ ...io, cwd: target })
    if (report.diagnostics.length) io.stderr.write(await report.human())
    if (!report.ok) return 1
  }
  io.stdout.write(
    `Created ${title}\n  ${cd}\n${install ? '' : `  ${pm} install\n`}  ${pm} run dev\n`,
  )
  return 0
}
