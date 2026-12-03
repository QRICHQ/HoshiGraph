import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hoshi, json, project, write } from './test-support'

const fixture = fileURLToPath(
  new URL('../../project/src/__fixtures__/projects/01-galgame/', import.meta.url),
)
async function competing() {
  const root = await project({
    'hoshi.config.ts':
      "export default { plugins: ['@hoshigraph/plugin-std-vn', 'other'], aliases: { dialogue: 'vn.say' } }\n",
    'scripts/main.hoshi': '# start\n@undefined_command\n',
    'node_modules/other/package.json': JSON.stringify({
      name: 'other',
      version: '1.0.0',
      type: 'module',
      hoshigraph: { kind: 'plugin', id: 'other', engine: '>=0.0.0', runtime: './runtime.js' },
    }),
    'node_modules/other/runtime.js': `export default { id: 'other', setup(api) {
      api.command('say', { args: { value: { type: 'text', positional: 0 } }, run(ctx) { return ctx.done() } })
      api.fn('read', { minArgs: 0, call() { return 1 } })
      api.fn('roll', { minArgs: 1, maxArgs: 2, effect: 'random', call() { return 1 } })
    } }`,
  })
  return root
}

describe('hoshi docs', () => {
  it('lists every official command with metadata in full-name order, excluding builtins', async () => {
    const result = await hoshi(fixture, ['docs', '--json'])
    expect(result.code, result.stderr || result.stdout).toBe(0)
    const commands = json(result).commands as {
      name: string
      short: string
      plugin: string
      description?: string
    }[]
    expect(commands).toHaveLength(19)
    expect(commands.map((c) => c.name)).toEqual(commands.map((c) => c.name).sort())
    for (const entry of commands) {
      expect(entry.description).toEqual(expect.any(String))
      expect(entry.name).toBe(`${entry.plugin}.${entry.short}`)
      expect(entry.plugin).not.toBe('core')
    }
    expect(json(result)).toMatchObject({ ok: true, diagnostics: [], functions: [] })
  })
  it('loads schemas without compiling or writing locks, includes plugin functions only', async () => {
    const root = await competing()
    const result = await hoshi(root, ['docs', '--json'])
    expect(result.code, result.stderr || result.stdout).toBe(0)
    expect(json(result)).toMatchObject({
      commands: expect.arrayContaining([{ name: 'other.say', short: 'say', plugin: 'other' }]),
      functions: [
        { name: 'other.read', plugin: 'other', minArgs: 0, effect: 'read' },
        { name: 'other.roll', plugin: 'other', minArgs: 1, maxArgs: 2, effect: 'random' },
      ],
    })
    expect(await readdir(path.join(root, 'scripts'))).toEqual(['main.hoshi'])
  })
  it('resolves full names, short names and registry aliases with compiler-visible schemas only', async () => {
    const root = await competing()
    for (const name of ['vn.say', 'dialogue']) {
      const result = await hoshi(root, ['docs', name, '--json'])
      expect(result.code, result.stderr || result.stdout).toBe(0)
      const command = json(result).command as { schema: Record<string, unknown> }
      expect(command).toMatchObject({
        name: 'vn.say',
        short: 'say',
        plugin: 'vn',
        schema: {
          foreground: true,
          ai: {
            description: expect.any(String),
            pitfalls: expect.arrayContaining([expect.stringContaining('textSpeed')]),
          },
          args: { text: { type: 'text', positional: 0 } },
        },
      })
      for (const callback of ['run', 'wake', 'prompt', 'mount'])
        expect(command.schema).not.toHaveProperty(callback)
    }
    expect(json(await hoshi(root, ['docs', '@choice', '--json']))).toMatchObject({
      command: {
        name: 'vn.choice',
        schema: {
          flow: 'select',
          body: 'clauses',
          items: { label: 'text' },
          events: { timeout: {} },
        },
      },
    })
  })
  it('reports unknown and ambiguous names as usage errors with candidates on stderr only', async () => {
    const root = await competing()
    for (const name of ['say', 'unknown']) {
      const result = await hoshi(root, ['docs', name, '--json'])
      expect(result).toMatchObject({ code: 2, stdout: '' })
      expect(result.stderr).toContain('vn.say')
      expect(result.stderr).toContain('other.say')
      expect(result.stderr).toContain(name === 'say' ? 'Ambiguous' : 'Unknown')
    }
  })
  it('renders list and schema arguments, body, events and pitfalls for humans', async () => {
    const list = await hoshi(fixture, ['docs'])
    expect(list.code).toBe(0)
    expect(list.stdout).toContain('@say  vn.say  ')
    const single = await hoshi(fixture, ['docs', 'choice'])
    expect(single.code).toBe(0)
    for (const text of [
      '@choice  vn.choice',
      'Arguments:',
      'timeout',
      'Body: clauses',
      'Events:',
      'Pitfall:',
      'item id',
    ])
      expect(single.stdout).toContain(text)
  })
  it('reports project loading errors in JSON and human output', async () => {
    const root = await project({})
    await write(root, 'hoshi.config.ts', 'export default {')
    for (const flags of [['--json'], []]) {
      const result = await hoshi(root, ['docs', ...flags])
      expect(result.code).toBe(1)
      expect(result.stderr).toBe('')
      if (flags.length)
        expect(json(result)).toMatchObject({
          ok: false,
          diagnostics: [expect.objectContaining({ severity: 'error' })],
        })
      else expect(result.stdout).toContain('HS5002')
    }
  })
})
