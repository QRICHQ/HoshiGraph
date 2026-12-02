import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { hoshi, json, project, read, write } from './test-support'

it('creates project instructions from a subdirectory and warns only for an outdated marked block', async () => {
  const root = await project({ 'scripts/main.hoshi': '# start\n@end\n' })
  const cwd = path.join(root, 'scripts')
  const check = async () => json(await hoshi(cwd, ['check', '--json']))
  expect((await check()).diagnostics).toEqual([])
  expect(await readdir(root)).not.toContain('AGENTS.md')
  expect(json(await hoshi(cwd, ['agents', 'sync', '--json']))).toEqual({
    ok: true,
    diagnostics: [],
  })
  const original = await read(root, 'AGENTS.md')
  expect(original).toContain('# Project notes')
  expect(await read(root, 'CLAUDE.md')).toBe('@AGENTS.md\n')
  await write(root, 'AGENTS.md', original.replace('## Commands', '## Outdated'))
  expect(await check()).toMatchObject({
    ok: true,
    diagnostics: [
      {
        code: 'HS5303',
        severity: 'warning',
        message: expect.stringContaining('hoshi agents sync'),
      },
    ],
  })
  expect(await read(root, 'AGENTS.md')).toContain('## Outdated')
  expect((await hoshi(cwd, ['agents', 'sync'])).code).toBe(0)
  expect(await read(root, 'AGENTS.md')).toBe(original)
  expect((await check()).diagnostics).toEqual([])
  for (const text of ['Handwritten only', '<!-- hoshi:generated:start -->']) {
    await write(root, 'AGENTS.md', text)
    expect((await check()).diagnostics).toEqual([])
  }
})

it('prints load diagnostics and leaves instructions alone when loading fails', async () => {
  const root = await project({ 'AGENTS.md': 'Keep this.', 'logic/bad.ts': 'export const bad = 7' })
  const result = await hoshi(root, ['agents', 'sync', '--json'])
  expect(result.code).toBe(1)
  expect(json(result)).toMatchObject({
    ok: false,
    diagnostics: [{ code: 'HS5109', file: 'logic/bad.ts' }],
  })
  expect(await read(root, 'AGENTS.md')).toBe('Keep this.')
  expect(await readdir(root)).not.toContain('CLAUDE.md')
})
