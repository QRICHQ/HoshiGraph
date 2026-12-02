import { cp, readdir, symlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Recording, Vm } from '@hoshigraph/core'
import { compileProject, loadProject, runtimeOptions } from '@hoshigraph/project'
import { describe, expect, it } from 'vitest'
import { hoshi, json, project, read, write } from './test-support'

const command = ['run', '--headless', '--json']
const script =
  '# start\nHello.\n@choice\n  - First\n    @end good\n  - Second\n    @end bad\n# alternate\n@end other\n# parameter(value)\n@end\n'
async function runProject(source = script) {
  return project({ 'scripts/main.hoshi': source })
}
async function recording(root: string): Promise<Recording> {
  return JSON.parse(await read(root, 'recording.json')) as Recording
}
async function stressProject() {
  const root = await project({})
  const fixture = fileURLToPath(
    new URL('../../project/src/__fixtures__/projects/01-galgame/', import.meta.url),
  )
  await cp(fixture, root, { recursive: true })
  for (const name of ['stage', 'audio'])
    await symlink(
      fileURLToPath(new URL(`../../../plugins/std-${name}/`, import.meta.url)),
      path.join(root, `node_modules/@hoshigraph/plugin-std-${name}`),
    )
  await symlink(
    fileURLToPath(new URL('../../plugin-sdk/', import.meta.url)),
    path.join(root, 'node_modules/@hoshigraph/plugin-sdk'),
  )
  return root
}
async function custom(source: string, definition: string) {
  return project({
    'hoshi.config.ts': "export default { plugins: ['test-plugin'] }\n",
    'scripts/main.hoshi': source,
    'node_modules/test-plugin/package.json': JSON.stringify({
      name: 'test-plugin',
      version: '1.0.0',
      type: 'module',
      hoshigraph: { kind: 'plugin', id: 'test', engine: '>=0.0.0', runtime: './runtime.js' },
    }),
    'node_modules/test-plugin/runtime.js': `export default { id: 'test', setup(api) { api.command('park', ${definition}) } }`,
  })
}

describe('hoshi run', () => {
  it('stops at the first decision, maps nested transcript sources and uses root-relative paths', async () => {
    const root = await runProject()
    const result = await hoshi(path.join(root, 'scripts'), command)
    expect(result.code, result.stderr || result.stdout).toBe(0)
    expect(json(result)).toMatchObject({
      ok: true,
      outcome: 'stopped',
      tick: 0,
      stop: {
        label: 'start',
        at: { file: 'scripts/main.hoshi', line: 3 },
        prompt: { kind: 'choice', options: [{ label: 'First' }, { label: 'Second' }] },
      },
      transcript: [
        { at: { file: 'scripts/main.hoshi', line: 2 }, kind: 'say', show: { text: 'Hello.' } },
      ],
      state: { vars: {}, persistent: {}, slices: {} },
    })
    expect(await read(root, 'scripts/main.hoshi.lock')).toContain('Hello.')
  })
  it('answers choices with one-based numbers and supports --from and --seed', async () => {
    const root = await runProject()
    const result = await hoshi(root, [
      ...command,
      '--choices',
      '2',
      '--seed',
      '42',
      '--record',
      'recording.json',
    ])
    expect(result.code, result.stderr || result.stdout).toBe(0)
    expect(json(result)).toMatchObject({ outcome: 'ended', ending: 'bad', stop: null })
    expect((await recording(root)).options.seed).toBe(42)
    expect(json(await hoshi(root, [...command, '--from', 'alternate']))).toMatchObject({
      outcome: 'ended',
      ending: 'other',
      transcript: [],
    })
  })
  it.each([
    ['good', ['--choices', '1,1,1,1']],
    ['normal', ['--choices', '1,1,1,2']],
    ['bad', ['--choices', '2,1,2,2']],
    ['normal', ['--inputs', 'answers.json']],
  ])('acceptance #2: stress test 01 reaches %s with %j', async (ending, flags) => {
    const root = await stressProject()
    await write(
      root,
      'answers.json',
      JSON.stringify([{ option: 0 }, { option: 0 }, { wait: 'next' }, { option: 1 }]),
    )
    const result = await hoshi(root, [...command, ...flags])
    expect(result.code, result.stderr || result.stdout).toBe(0)
    expect(json(result)).toMatchObject({
      outcome: 'ended',
      ending: null,
      state: { vars: { player: '悠' }, persistent: { endings: { [ending]: true } } },
    })
    if (ending === 'good') {
      const transcript = json(result).transcript as { at: { file: string; line: number } }[]
      expect(
        transcript.filter(
          (entry) => entry.at.file === 'scripts/main.hoshi' && entry.at.line === 131,
        ),
      ).toHaveLength(1)
    }
    if (flags[0] === '--inputs')
      expect(JSON.stringify(json(result).transcript)).toContain('"wait":"next"')
  })
  it.each([[], ['--choices', '1']])(
    'records and replays a stopped or ended VM: %j',
    async (...flags) => {
      const root = await runProject()
      const original = await hoshi(root, [...command, ...flags, '--record', 'recording.json'])
      expect(original.code, original.stderr || original.stdout).toBe(0)
      const file = await recording(root)
      const replayed = await hoshi(root, [...command, '--inputs', 'recording.json'])
      expect(replayed.code, replayed.stderr || replayed.stdout).toBe(0)
      expect(json(replayed)).toMatchObject({
        ...json(original),
        transcript: [],
        replay: { applied: file.entries.length, contentChanged: false, runtimeChanged: false },
      })
      expect((await readdir(root)).some((name) => name.endsWith('.tmp'))).toBe(false)
    },
  )
  it('replays a halted VM with its positioned runtime diagnostic', async () => {
    const root = await runProject('# start\n@input missing\n@end\n')
    const original = await hoshi(root, [...command, '--record', 'recording.json'])
    expect(original.code).toBe(1)
    const result = await hoshi(root, [...command, '--inputs', 'recording.json'])
    expect(result.code).toBe(1)
    expect(json(result)).toMatchObject({
      outcome: 'halted',
      transcript: [],
      stop: null,
      diagnostics: [{ code: 'HS6021', file: 'scripts/main.hoshi', line: 2 }],
      replay: { applied: 0, contentChanged: false, runtimeChanged: false },
    })
  })
  it('reports a tampered entry, retaining the actual stopped VM and an empty transcript', async () => {
    const root = await runProject()
    await hoshi(root, [...command, '--choices', '1', '--record', 'recording.json'])
    const file = await recording(root)
    const entry = file.entries[0]
    if (!entry) throw new Error('No recorded entry')
    entry.hash = '0'.repeat(64)
    await write(root, 'tampered.json', JSON.stringify(file))
    const result = await hoshi(root, [...command, '--inputs', 'tampered.json'])
    expect(result.code).toBe(1)
    expect(json(result)).toMatchObject({
      ok: false,
      outcome: 'diverged',
      transcript: [],
      diagnostics: [{ code: 'HS6049', message: expect.stringContaining('entry 0') }],
      replay: { applied: 0, divergence: { entry: 0, reason: 'hash' } },
    })
    expect(json(result).state).not.toBeNull()
  })
  it('does not fabricate state when replay cannot load its initial save', async () => {
    const root = await runProject()
    await hoshi(root, [...command, '--record', 'recording.json'])
    const loaded = await loadProject(root)
    if (!loaded.project) throw new Error('No project')
    const compiled = await compileProject(loaded.project)
    if (!compiled.compile?.program) throw new Error('No program')
    const assembled = await runtimeOptions(loaded.project, compiled.compile.program)
    if (!assembled.options) throw new Error('No options')
    const saved = Vm.start({ ...assembled.options, seed: 0 }).save()
    const file = await recording(root)
    file.initial.save = JSON.parse(JSON.stringify(saved))
    const save = file.initial.save
    if (!save) throw new Error('No save')
    await write(root, 'scripts/main.hoshi', script.replace('Hello.', '@input missing'))
    file.initial.restart = false
    await write(root, 'load.json', JSON.stringify(file))
    const result = await hoshi(root, [...command, '--inputs', 'load.json'])
    expect(result.code).toBe(1)
    expect(json(result)).toMatchObject({
      outcome: 'diverged',
      state: null,
      stop: null,
      transcript: [],
      replay: { divergence: { entry: -1, reason: 'load' } },
      diagnostics: [{ code: 'HS6049' }],
    })
  })
  it('positions runtime errors, including errors from prompt callbacks', async () => {
    const root = await runProject('# start\n@input missing\n@end\n')
    const result = await hoshi(root, command)
    expect(result.code).toBe(1)
    expect(json(result)).toMatchObject({
      outcome: 'halted',
      diagnostics: [{ code: 'HS6021', file: 'scripts/main.hoshi', line: 2 }],
    })
    const throwing = await custom(
      '# start\n@park\n@end\n',
      "{ foreground: true, run(ctx) { return ctx.park({}) }, prompt() { throw new Error('bad prompt') } }",
    )
    const prompted = await hoshi(throwing, command)
    expect(prompted.code, prompted.stderr || prompted.stdout).toBe(1)
    expect(json(prompted)).toMatchObject({
      outcome: 'error',
      diagnostics: [{ code: 'HS6021', file: 'scripts/main.hoshi', line: 2 }],
    })
  })
  it('reports stuck, invalid answers and tick limits with the stopped location', async () => {
    const root = await runProject()
    const invalid = await hoshi(root, [...command, '--choices', '3'])
    expect(invalid.code).toBe(1)
    expect(json(invalid)).toMatchObject({
      outcome: 'stopped',
      diagnostics: [{ code: 'HS6048', line: 3, message: expect.stringContaining('start') }],
    })
    await write(root, 'answers.json', '[{"wait":"next"}]')
    const stuck = await hoshi(root, [...command, '--inputs', 'answers.json'])
    expect(stuck.code).toBe(1)
    expect(json(stuck)).toMatchObject({
      outcome: 'stuck',
      diagnostics: [{ code: 'HS6046', line: 3 }],
    })
    const parked = await custom('# start\n@park\n@end\n', '{ run(ctx) { return ctx.park({}) } }')
    expect(json(await hoshi(parked, command))).toMatchObject({
      outcome: 'stuck',
      stop: null,
      diagnostics: [{ code: 'HS6046', line: 2 }],
    })
    const delayed = await runProject('# start\n@wait 86401s\n@end\n')
    const limit = await hoshi(delayed, command)
    expect(limit.code).toBe(1)
    expect(json(limit)).toMatchObject({
      outcome: 'limit',
      tick: 86400001,
      diagnostics: [{ code: 'HS6047', line: 2 }],
    })
  })
  it('validates answer and recording structures through core', async () => {
    const root = await runProject()
    for (const [value, code] of [
      [[{ option: -1 }], 'HS6044'],
      [{}, 'HS6043'],
    ] as const) {
      await write(root, 'answers.json', JSON.stringify(value))
      const result = await hoshi(root, [...command, '--inputs', 'answers.json'])
      expect(result.code).toBe(1)
      expect(json(result)).toMatchObject({ diagnostics: [{ code }] })
    }
  })
  it('honors --frozen and does not run or record after compile errors', async () => {
    const root = await runProject()
    const frozen = await hoshi(root, [...command, '--frozen'])
    expect(frozen.code).toBe(1)
    expect(json(frozen)).toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'HS5302' })],
    })
    expect(await readdir(path.join(root, 'scripts'))).toEqual(['main.hoshi'])
    await hoshi(root, command)
    expect((await hoshi(root, [...command, '--frozen'])).code).toBe(0)
    await write(root, 'scripts/main.hoshi', '# start\n@unknown\n@end\n')
    const failed = await hoshi(root, [...command, '--record', 'recording.json'])
    expect(failed.code).toBe(1)
    expect(json(failed).outcome).toBeUndefined()
    expect(await readdir(root)).not.toContain('recording.json')
  })
  it('prints generic transcript lines, numbered options and a final summary', async () => {
    const root = await runProject()
    const result = await hoshi(path.join(root, 'scripts'), ['run', '--headless'])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('main.hoshi:2  say  {')
    expect(result.stdout).not.toContain('scripts/main.hoshi')
    expect(result.stdout).toContain('→ advance')
    expect(result.stdout).toContain('1. First\n  2. Second')
    expect(result.stdout).toMatch(/stopped \(answers exhausted\) at tick 0\n$/)
    expect(result.stderr).toBe('')
  })
  it.each([
    ['run'],
    [...command, '--from', 'missing'],
    [...command, '--from', 'toString'],
    [...command, '--from', 'parameter'],
    [...command, '--choices', '0'],
    [...command, '--choices', '1,-1'],
    [...command, '--choices', '1.5'],
    [...command, '--choices', '1e0'],
    [...command, '--choices', '1.0'],
    [...command, '--seed', ''],
    [...command, '--choices', '1,'],
    [...command, '--choices', 'x'],
    [...command, '--choices', '9007199254740992'],
    [...command, '--choices', '1', '--inputs', 'answers.json'],
    [...command, '--seed=-1'],
    [...command, '--seed', 'NaN'],
    [...command, '--seed', '1.5'],
    [...command, '--seed', '9007199254740992'],
    [...command, '--inputs', 'missing.json'],
    [...command, '--inputs', 'bad.json'],
    [...command, '--inputs', 'recording.json', '--from', 'alternate'],
    [...command, '--inputs', 'recording.json', '--record', 'other.json'],
  ])('writes only to stderr for invalid %j arguments in case %#', async (...args) => {
    const root = await runProject()
    await write(root, 'bad.json', '{')
    await hoshi(root, [...command, '--record', 'recording.json'])
    const result = await hoshi(root, args)
    expect(result, result.stdout).toMatchObject({
      code: 2,
      stdout: '',
      stderr: expect.stringMatching(/^error: /),
    })
  })
})

it('applies a preset before the first command and records the applied start save', async () => {
  const root = await runProject(
    '@state\n  score = 0\n@persistent\n  wins = 0\n# start\n$ score += 1\n@end start\n# bonus\n$ score += 10\n@end bonus\n',
  )
  await write(
    root,
    '.hoshi/presets/007.yaml',
    'from: bonus\nvars: {score: 8}\npersistent: {wins: 3}\n',
  )
  const preset = [...command, '--preset', '007']
  expect(json(await hoshi(root, preset))).toMatchObject({
    ending: 'bonus',
    state: { vars: { score: 18 }, persistent: { wins: 3 } },
  })
  const result = await hoshi(root, [...preset, '--from', 'start', '--record', 'recording.json'])
  expect(json(result)).toMatchObject({
    ok: true,
    ending: 'start',
    state: { vars: { score: 9 }, persistent: { wins: 3 } },
  })
  const file = await recording(root)
  expect(file.initial).toMatchObject({
    save: { state: { vars: { score: 8 } } },
    persistent: { vars: { wins: 3 } },
  })
  expect(json(await hoshi(root, [...command, '--inputs', 'recording.json']))).toMatchObject({
    ok: true,
    ending: 'start',
    state: json(result).state,
  })
  expect(await hoshi(root, [...preset, '--inputs', 'recording.json'])).toMatchObject({
    code: 2,
    stdout: '',
  })
})

it('accepts scripted answers with a preset and rejects missing or invalid presets as usage errors', async () => {
  const root = await runProject()
  await write(root, 'answers.json', '[{"option":1}]')
  await write(root, '.hoshi/presets/empty.yaml', '{}')
  expect(
    json(await hoshi(root, [...command, '--inputs', 'answers.json', '--preset', 'empty'])),
  ).toMatchObject({ ok: true, ending: 'bad' })
  await write(root, '.hoshi/presets/invalid.yaml', 'vars: []')
  await write(root, '.hoshi/presets/unknown.yaml', 'persistent: {missing: 1}')
  await write(root, '.hoshi/presets/bad-label.yaml', 'from: parameter')
  for (const name of ['missing', '../empty', 'invalid', 'unknown', 'bad-label']) {
    const result = await hoshi(root, [...command, '--preset', name])
    expect(result).toMatchObject({ code: 2, stdout: '' })
    expect(result.stderr).toContain('preset')
  }
})
