import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { width } from './report'
import { hoshi, json, project, read, write } from './test-support'

const clean = '# start\n放学后的教室。\n@end\n'
/** Two identical lines move from start to other: each new entry gets two candidates (C5.4). */
const before = '# start\n相同的台词\n相同的台词\n-> other\n# other\n@end\n'
const after = '# start\n-> other\n# other\n相同的台词\n相同的台词\n@end\n'

async function ambiguous(): Promise<string> {
  const root = await project({ 'scripts/main.hoshi': before })
  expect((await hoshi(root, ['check'])).code).toBe(0)
  await write(root, 'scripts/main.hoshi', after)
  return root
}
type Ambiguities = { id: string; line: number; candidates: { id: string }[] }[]

describe('hoshi fmt', () => {
  it('writes only changed files and exits with 1 without writing in --check mode', async () => {
    const root = await project({ 'scripts/a.hoshi': '# start\n＠end\n', 'scripts/b.hoshi': clean })
    const checked = await hoshi(root, ['fmt', '--check'])
    expect(checked).toEqual({
      code: 1,
      stdout: 'scripts/a.hoshi\n1 file needs formatting\n',
      stderr: '',
    })
    expect(await read(root, 'scripts/a.hoshi')).toBe('# start\n＠end\n')
    expect(await hoshi(root, ['fmt'])).toMatchObject({
      code: 0,
      stdout: 'scripts/a.hoshi\nFormatted 1 file\n',
    })
    expect(await read(root, 'scripts/a.hoshi')).toBe('# start\n@end\n')
    expect(await readdir(path.join(root, 'scripts'))).toEqual(['a.hoshi', 'b.hoshi'])
    expect(await hoshi(root, ['fmt', '--check'])).toMatchObject({
      code: 0,
      stdout: '2 files already formatted\n',
    })
  })
  it('formats files with a broken config without executing it or loading plugins', async () => {
    const root = await project({
      'hoshi.config.ts': 'export default {',
      'scripts/a.hoshi': '# start\n＠end\n',
    })
    expect((await hoshi(root, ['fmt'])).code).toBe(0)
    expect(await read(root, 'scripts/a.hoshi')).toBe('# start\n@end\n')
  })
  it('limits formatting to paths relative to the current directory and rejects unmatched or external paths as usage errors', async () => {
    const root = await project({
      'scripts/ch1/a.hoshi': '# a\n＠end\n',
      'scripts/ch2/b.hoshi': '# b\n＠end\n',
    })
    const cwd = path.join(root, 'scripts')
    expect(await hoshi(cwd, ['fmt', '--check', '--json', 'ch1'])).toMatchObject({ code: 1 })
    expect(json(await hoshi(cwd, ['fmt', '--check', '--json', 'ch1']))).toEqual({
      ok: false,
      diagnostics: [],
      files: ['scripts/ch1/a.hoshi'],
    })
    expect((await hoshi(cwd, ['fmt', '--check', 'ch2/b.hoshi'])).stdout).toBe(
      'ch2/b.hoshi\n1 file needs formatting\n',
    )
    expect(await hoshi(cwd, ['fmt', 'ch3'])).toEqual({
      code: 2,
      stdout: '',
      stderr: 'error: ch3 matches no script under scripts/\n',
    })
    expect((await hoshi(cwd, ['fmt', '../..'])).stderr).toBe(
      'error: ../.. is outside the project\n',
    )
  })
  it('skips formatting and writing unreadable files', async () => {
    const bad = new Uint8Array([0x23, 0x20, 0xc3, 0x28])
    const root = await project({ 'scripts/bad.hoshi': bad })
    const result = json(await hoshi(root, ['fmt', '--json']))
    expect(result).toMatchObject({
      ok: false,
      files: [],
      diagnostics: [{ code: 'HS5101', file: 'scripts/bad.hoshi' }],
    })
    expect(result.diagnostics).toEqual([expect.not.objectContaining({ line: expect.anything() })])
  })
})

describe('hoshi check', () => {
  it('writes the first lockfile and reports HS5302 without writing under --frozen', async () => {
    const root = await project({ 'scripts/main.hoshi': clean })
    const frozen = await hoshi(root, ['check', '--frozen', '--json'])
    expect(frozen.code).toBe(1)
    expect(json(frozen)).toEqual({
      ok: false,
      diagnostics: [
        {
          file: 'scripts/main.hoshi.lock',
          severity: 'error',
          code: 'HS5302',
          message:
            'scripts/main.hoshi.lock is out of date; run hoshi check without --frozen and commit the result',
        },
      ],
      locks: [{ file: 'scripts/main.hoshi.lock', action: 'write' }],
    })
    expect(await readdir(path.join(root, 'scripts'))).toEqual(['main.hoshi'])
    expect(await hoshi(root, ['check'])).toEqual({
      code: 0,
      stdout: 'updated scripts/main.hoshi.lock\nNo problems in 1 file\n',
      stderr: '',
    })
    expect(await hoshi(root, ['check', '--frozen'])).toMatchObject({
      code: 0,
      stdout: 'No problems in 1 file\n',
    })
  })
  it('exits with 1 on errors, leaves the lockfile untouched and lists project diagnostics before compiler diagnostics', async () => {
    const root = await project({
      'hoshi.config.ts': "export default { plugins: ['@hoshigraph/plugin-std-vn'], extra: 1 }",
      'scripts/main.hoshi': '# start\n@bogus\n@end\n',
    })
    const result = await hoshi(root, ['check', '--json'])
    expect(result.code).toBe(1)
    expect(json(result)).toEqual({
      ok: false,
      diagnostics: [
        {
          file: 'hoshi.config.ts',
          severity: 'warning',
          code: 'HS5005',
          message: 'Unknown config field extra',
        },
        {
          file: 'scripts/main.hoshi',
          line: 2,
          col: 2,
          endLine: 2,
          endCol: 7,
          severity: 'error',
          code: 'HS2101',
          message: 'Unknown command: bogus',
        },
      ],
      locks: [],
    })
    expect(await readdir(path.join(root, 'scripts'))).toEqual(['main.hoshi'])
  })
  it('prints paths relative to the current directory and aligns underlines by display width', async () => {
    const root = await project({ 'scripts/main.hoshi': '# start\n放学后的教室{bogus}。\n@end\n' })
    const result = await hoshi(path.join(root, 'scripts'), ['check'])
    expect(result).toMatchObject({ code: 1, stderr: '' })
    expect(result.stdout).toBe(
      [
        'error HS2301: Unknown text tag: bogus',
        '  --> main.hoshi:2:8',
        '  |',
        '2 | 放学后的教室{bogus}。',
        `  | ${' '.repeat(13)}^^^^^`,
        '',
        '1 error in 1 file\n',
      ].join('\n'),
    )
  })
  it('prints paths relative to the current directory even when config loading fails', async () => {
    const root = await project({
      'hoshi.config.ts': 'export default {',
      'scripts/main.hoshi': clean,
    })
    const result = await hoshi(path.join(root, 'scripts'), ['check'])
    expect(result.code).toBe(1)
    expect(result.stdout).toContain('  --> ../hoshi.config.ts\n')
  })
  it('locates conflict markers in the original lockfile text even after a rewrite', async () => {
    const root = await project({ 'scripts/main.hoshi': clean })
    await hoshi(root, ['check'])
    const lock = await read(root, 'scripts/main.hoshi.lock')
    const conflicted = `<<<<<<< ours\n${lock}=======\n${lock}>>>>>>> theirs\n`
    const position = { line: 1, col: 1, endLine: 1, endCol: 13 }
    await write(root, 'scripts/main.hoshi.lock', conflicted)
    const frozen = json(await hoshi(root, ['check', '--frozen', '--json']))
    expect(frozen.diagnostics).toMatchObject([{ code: 'HS3002', ...position }, { code: 'HS5302' }])
    const written = json(await hoshi(root, ['check', '--json']))
    expect(written).toMatchObject({ ok: true, diagnostics: [{ code: 'HS3002', ...position }] })
    expect(await read(root, 'scripts/main.hoshi.lock')).toBe(lock)
  })
  it('reports HS5001 when no project is found', async () => {
    const result = await hoshi(path.parse(process.cwd()).root, ['check', '--json'])
    expect(result.code).toBe(1)
    expect(json(result)).toMatchObject({ ok: false, diagnostics: [{ code: 'HS5001' }], locks: [] })
  })
  it('checks the stress fixture project in place with no diagnostics or lockfile changes', async () => {
    const fixture = fileURLToPath(
      new URL('../../project/src/__fixtures__/projects/01-galgame/', import.meta.url),
    )
    expect(await hoshi(fixture, ['check', '--frozen'])).toEqual({
      code: 0,
      stdout: 'No problems in 1 file\n',
      stderr: '',
    })
  })
})

describe('hoshi ids resolve', () => {
  it('lists only ambiguities with one-based line numbers under --json', async () => {
    const root = await ambiguous()
    const result = json(await hoshi(root, ['ids', 'resolve', '--json']))
    expect(result).toMatchObject({
      ok: true,
      diagnostics: [
        { code: 'HS3101', line: 4 },
        { code: 'HS3101', line: 5 },
      ],
      locks: [{ file: 'scripts/main.hoshi.lock' }],
    })
    const list = result.ambiguities as Ambiguities
    expect(list.map((a) => [a.line, a.candidates.length])).toEqual([
      [4, 2],
      [5, 2],
    ])
  })
  it('revives the selected ID, narrows the other ambiguity to one candidate and clears candidates with new', async () => {
    const root = await ambiguous()
    const [first, second] = json(await hoshi(root, ['ids', 'resolve', '--json']))
      .ambiguities as Ambiguities
    const candidate = first?.candidates[0]?.id ?? ''
    const resolved = await hoshi(root, ['ids', 'resolve', first?.id ?? '', candidate])
    expect(resolved).toMatchObject({ code: 0, stderr: '' })
    // Only the line still ambiguous is warned about; the resolved one is not.
    expect(resolved.stdout).toContain('--> scripts/main.hoshi:5:1')
    expect(resolved.stdout).not.toContain('--> scripts/main.hoshi:4:1')
    expect(
      resolved.stdout.endsWith(
        `updated scripts/main.hoshi.lock\n${first?.id} is now ${candidate}, the earlier line\n`,
      ),
    ).toBe(true)
    const rest = json(await hoshi(root, ['ids', 'resolve', '--json'])).ambiguities as Ambiguities
    expect(rest).toMatchObject([
      { id: second?.id, candidates: [expect.not.objectContaining({ id: candidate })] },
    ])
    expect((await hoshi(root, ['ids', 'resolve', second?.id ?? '', 'new'])).code).toBe(0)
    expect(json(await hoshi(root, ['ids', 'resolve', '--json'])).ambiguities).toEqual([])
    expect(await hoshi(root, ['check', '--frozen'])).toMatchObject({ code: 0 })
  })
  it('reports HS3103 without writing for an invalid selection', async () => {
    const root = await ambiguous()
    await hoshi(root, ['check'])
    const lock = await read(root, 'scripts/main.hoshi.lock')
    const result = await hoshi(root, ['ids', 'resolve', 'zzzzzzzz', 'new', '--json'])
    expect(result.code).toBe(1)
    expect(json(result)).toMatchObject({ ok: false })
    expect((json(result).diagnostics as { code: string }[]).map((d) => d.code)).toEqual([
      'HS3103',
      'HS3101',
      'HS3101',
    ])
    expect(await read(root, 'scripts/main.hoshi.lock')).toBe(lock)
  })
  it('prompts again on invalid input and uses each answer to update the remaining questions', async () => {
    const root = await ambiguous()
    const result = await hoshi(root, ['ids', 'resolve'], ['x', '1', '1'])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('2 ambiguous lines\n')
    expect(result.stdout).toContain('Please answer 1-2, n, s or q.\n')
    // The first answer revives one candidate, so the second question offers only the other.
    expect(result.stdout).toContain('Which earlier line is this? [1/n/s/q] ')
    expect(result.stdout.endsWith('updated scripts/main.hoshi.lock\nResolved 2, skipped 0\n')).toBe(
      true,
    )
    expect(json(await hoshi(root, ['ids', 'resolve', '--json'])).ambiguities).toEqual([])
  })
  it('preserves earlier selections when the user skips a question or input ends', async () => {
    const root = await ambiguous()
    const result = await hoshi(root, ['ids', 'resolve'], ['s'])
    expect(result.stdout.endsWith('Resolved 0, skipped 1\n')).toBe(true)
    expect(json(await hoshi(root, ['ids', 'resolve', '--json'])).ambiguities).toHaveLength(2)
  })
  it('reports project errors and exits with 1', async () => {
    const root = await project({
      'hoshi.config.ts':
        "export default { plugins: ['@hoshigraph/plugin-std-vn'], entry: { label: 'missing' } }",
      'scripts/main.hoshi': clean,
    })
    const result = await hoshi(root, ['ids', 'resolve', '--json'])
    expect(result.code).toBe(1)
    expect(json(result)).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'HS5006' }],
      ambiguities: [],
    })
  })
  it('lists ambiguities and exits with 2 when stdin is not a terminal', async () => {
    const root = await ambiguous()
    const result = await hoshi(root, ['ids', 'resolve'])
    expect(result.code).toBe(2)
    expect(result.stdout).toContain('scripts/main.hoshi:4 · other\n')
    expect(result.stderr).toBe(
      'error: hoshi ids resolve needs a terminal to ask; run hoshi ids resolve <id> <candidate|new>\n',
    )
  })
  it('finishes immediately when there are no ambiguities', async () => {
    const root = await project({ 'scripts/main.hoshi': clean })
    expect(await hoshi(root, ['ids', 'resolve'])).toEqual({
      code: 0,
      stdout: 'updated scripts/main.hoshi.lock\nNo ambiguous lines\n',
      stderr: '',
    })
  })
})

describe('main', () => {
  it('treats unknown commands, unknown options and missing arguments as usage errors', async () => {
    const root = await project({})
    expect(await hoshi(root, ['unknown-command'])).toEqual({
      code: 2,
      stdout: '',
      stderr: 'error: Unknown command unknown-command\n',
    })
    expect((await hoshi(root, ['check', '--bogus'])).code).toBe(2)
    expect((await hoshi(root, ['ids', 'resolve', 'k3f9a2bc'])).stderr).toBe(
      'error: Expected hoshi ids resolve <id> <candidate|new>\n',
    )
    expect((await hoshi(root, ['ids', 'list'])).code).toBe(2)
  })
})

it('counts fullwidth characters as two columns, combining marks and BOM as zero and tabs as four', () => {
  expect(width('ab')).toBe(2)
  expect(width('灯泡，')).toBe(6)
  expect(width('　')).toBe(2)
  expect(width('é﻿')).toBe(1)
  expect(width('\t')).toBe(4)
  expect(width('🚀')).toBe(2)
})
