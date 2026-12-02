import { mkdir, readdir, readFile, symlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProject } from '@hoshigraph/project'
import { expect, it, vi } from 'vitest'
import { copyTemplate, packageManager } from './commands/new'
import { hoshi, json, project, read, write } from './test-support'

it.each([
  ['npm/11.2.0 node/v24', 'npm'],
  ['pnpm/10.34.7 npm/? node/v24', 'pnpm'],
  ['yarn/4.0.0 npm/?', 'yarn'],
  ['bun/1.2.0', 'bun'],
  ['other/1.0 npm/11', 'npm'],
  [undefined, 'npm'],
])('detects the installer from %s', (agent, expected) => {
  expect(packageManager(agent)).toBe(expected)
})

it('refuses a nonempty target before copying files or installing', async () => {
  const cwd = await project({})
  await write(cwd, 'demo/.keep', 'original')
  const install = vi.fn()
  const result = await hoshi(cwd, ['new', 'demo'], undefined, { install })
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('not empty')
  expect(await readdir(path.join(cwd, 'demo'))).toEqual(['.keep'])
  expect(await read(cwd, 'demo/.keep')).toBe('original')
  expect(install).not.toHaveBeenCalled()
})

it('copies the shipped template into an empty directory and plays both endings with the real plugins', async () => {
  const cwd = await project({})
  const title = `L'été __ID__ $& 夕方`
  const root = path.join(cwd, title)
  await mkdir(root)
  const install = vi.fn()
  const result = await hoshi(cwd, ['new', title, '--no-install'], undefined, {
    install,
    userAgent: 'pnpm/10',
  })
  expect(result.code, result.stderr).toBe(0)
  expect(result.stdout).toContain('pnpm run dev')
  expect(install).not.toHaveBeenCalled()
  const template = fileURLToPath(new URL('../templates/default/', import.meta.url))
  for (const entry of await readdir(template, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || ['hoshi.config.ts', 'AGENTS.md'].includes(entry.name)) continue
    const file = path.join(entry.parentPath, entry.name)
    const relative = path.relative(template, file)
    const target = path.join(
      root,
      path.dirname(relative),
      entry.name === 'gitignore' ? '.gitignore' : entry.name,
    )
    expect(await readFile(target)).toEqual(await readFile(file))
  }
  expect(await read(root, 'CLAUDE.md')).toBe('@AGENTS.md\n')
  expect(await read(root, 'AGENTS.md')).toContain('## Syntax quick reference')
  expect(await read(root, 'AGENTS.md')).toContain('`@choice`')
  const pkg = JSON.parse(await read(root, 'package.json'))
  const version = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ).version
  expect(pkg).toEqual({
    name: 'l-t-id',
    private: true,
    type: 'module',
    scripts: { dev: 'hoshi dev', build: 'hoshi build', check: 'hoshi check' },
    dependencies: {
      react: '^19.3.1',
      ...Object.fromEntries(
        [
          'cli',
          'plugin-sdk',
          'ui-kit',
          'plugin-std-vn',
          'plugin-std-stage',
          'plugin-std-audio',
        ].map((name) => [`@hoshigraph/${name}`, `^${version}`]),
      ),
    },
  })
  await symlink(
    fileURLToPath(new URL('../../project/node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
  )
  expect((await loadProject(root)).project?.config).toMatchObject({ title, id: pkg.name })
  const checked = await hoshi(root, ['check', '--json'])
  expect(checked.code, checked.stdout + checked.stderr).toBe(0)
  expect(json(checked).diagnostics).toEqual([])
  for (const [choice, ending] of [
    ['1', 'reunion'],
    ['2', 'farewell'],
  ] as const) {
    const run = await hoshi(root, ['run', '--headless', '--choices', choice, '--json'])
    expect(run.code, run.stdout + run.stderr).toBe(0)
    expect(json(run)).toMatchObject({ diagnostics: [], outcome: 'ended', ending })
  }
})

it('renames gitignore and preserves placeholders outside the root config', async () => {
  const cwd = await project({})
  const source = path.join(cwd, 'template')
  const target = path.join(cwd, 'demo')
  await write(source, 'gitignore', 'node_modules\ndist\n.hoshi/jobs\n')
  await write(source, 'nested/hoshi.config.ts', '__TITLE__')
  await mkdir(target)
  await copyTemplate(source, target, 'Demo', 'demo')
  expect((await readdir(target)).sort()).toEqual(['.gitignore', 'nested'])
  expect(await read(target, '.gitignore')).toBe(await read(source, 'gitignore'))
  expect(await read(target, 'nested/hoshi.config.ts')).toBe('__TITLE__')
})

it('keeps the files and prints the manual command after an installation failure', async () => {
  const cwd = await project({})
  const install = vi.fn().mockRejectedValue(new Error('offline'))
  const result = await hoshi(cwd, ['new', '星'], undefined, { install, userAgent: 'bun/1' })
  expect(install).toHaveBeenCalledExactlyOnceWith('bun', path.join(cwd, '星'))
  expect(result.code).toBe(1)
  expect(result.stderr).toMatch(/offline[\s\S]*bun install/)
  expect(JSON.parse(await read(cwd, '星/package.json')).name).toMatch(/^game-[0-9a-f]{8}$/)
})

it('refreshes the starter guide against the installed project', async () => {
  const cwd = await project({})
  const result = await hoshi(cwd, ['new', 'demo'], undefined, {
    install: async (_pm, root) => {
      await symlink(
        fileURLToPath(new URL('../../project/node_modules', import.meta.url)),
        path.join(root, 'node_modules'),
      )
      await write(root, 'logic/route.ts', 'export const route = (score) => score')
    },
  })
  expect(result.code, result.stderr).toBe(0)
  expect(await read(cwd, 'demo/AGENTS.md')).toContain('`route` (logic/route.ts)')
})
