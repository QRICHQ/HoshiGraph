import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { hoshi, project, read, write } from './test-support'

it('resolves --out from cwd, refuses unmarked directories before writing locks and prints a summary', async () => {
  const root = await project({
    'scripts/main.hoshi': '# start\nHello\n@end\n',
    'scripts/001/keep': 'original',
  })
  const cwd = path.join(root, 'scripts')
  const blocked = await hoshi(cwd, ['build', '--out', '001'])
  expect(blocked.code).toBe(2)
  expect(blocked.stderr).toContain('.hoshi-build')
  expect(await readdir(path.join(cwd, '001'))).toEqual(['keep'])
  expect(await readdir(cwd)).not.toContain('main.hoshi.lock')
  const success = await hoshi(cwd, ['build', '--out=002'])
  expect(success.code, success.stderr + success.stdout).toBe(0)
  expect(success.stdout).toMatch(/Built 002 \(\d+ files, \d+ bytes\)/)
  expect(await read(cwd, '002/.hoshi-build')).toBe('')
})

it('prints source diagnostics and leaves both absent and marked output untouched', async () => {
  const root = await project({ 'scripts/main.hoshi': '# start\n@missing\n' })
  const missing = await hoshi(root, ['build'])
  expect(missing.code).toBe(1)
  expect(missing.stdout).toMatch(/error HS2101[\s\S]*scripts\/main\.hoshi:2:/)
  expect(await readdir(root)).not.toContain('dist')
  await write(root, 'dist/.hoshi-build', '')
  await write(root, 'dist/keep', 'original')
  await write(root, 'scripts/main.hoshi', '# start\nHello\n@end\n')
  const frozen = await hoshi(root, ['build', '--frozen'])
  expect(frozen.code).toBe(1)
  expect(frozen.stdout).toContain('HS5302')
  expect(await readdir(path.join(root, 'scripts'))).not.toContain('main.hoshi.lock')
  expect(await read(root, 'dist/keep')).toBe('original')
})

it('keeps the previous locks when runtime data fails validation after compilation', async () => {
  const root = await project({ 'scripts/main.hoshi': '# start\nHello\n@end\n' })
  expect((await hoshi(root, ['check'])).code).toBe(0)
  const lock = await read(root, 'scripts/main.hoshi.lock')
  await write(
    root,
    'scripts/main.hoshi',
    '@data story from "story.yaml"\n# start\nChanged\nAnother line\n@end\n',
  )
  await write(root, 'data/story.yaml', 'bad: [')
  const result = await hoshi(root, ['build'])
  expect(result.code).toBe(1)
  expect(result.stdout).toContain('HS5104')
  expect(await read(root, 'scripts/main.hoshi.lock')).toBe(lock)
  expect(await readdir(root)).not.toContain('dist')
})
