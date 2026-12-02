import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, onTestFinished } from 'vitest'
import { processIO } from './io'
import { createMcpServer } from './mcp/server'
import { projectTools } from './mcp/tools'
import { hoshi, project, read, write } from './test-support'

async function connect(cwd: string) {
  const server = createMcpServer(async (name, args) => {
    const tool = projectTools.get(name)
    if (!tool) throw new Error(`Unknown tool: ${name}`)
    return tool.execute({ ...processIO(), cwd }, args)
  })
  const client = new Client({ name: 'test-client', version: '1' })
  const [left, right] = InMemoryTransport.createLinkedPair()
  await server.connect(left)
  await client.connect(right)
  onTestFinished(async () => {
    await client.close()
    await server.close()
  })
  async function call(name: string, args: Record<string, unknown> = {}, error = false) {
    const result = await client.callTool({ name, arguments: args })
    expect(
      Boolean(result.isError),
      `${name} ${JSON.stringify(args)} ${JSON.stringify(result.content)}`,
    ).toBe(error)
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify(result.structuredContent) },
    ])
    return result.structuredContent
  }
  return { client, call }
}

it('advertises eight tools, compiles cross-file in-memory scripts and returns CLI-equivalent results', async () => {
  const main = '# start\n-> finish\n'
  const root = await project({
    'hoshi.config.ts':
      "export default {id:'demo', title:'Demo',plugins:['@hoshigraph/plugin-std-vn']}",
    'scripts/main.hoshi': main,
    'scripts/ending.hoshi': '# finish\n@choice\n  - Good\n    @end good\n',
    'logic/routes.ts': 'export const route = () => 1',
    'plugins/custom.ts': "export default {id:'custom',setup(){}}",
    'characters/mio.yaml': 'name: Mio',
    '.hoshi/presets/example.yaml': 'from: finish',
  })
  const { client, call } = await connect(path.join(root, 'scripts'))
  expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
    'check',
    'get_command',
    'layout',
    'list_commands',
    'project_info',
    'run_headless',
    'screenshot',
    'validate',
  ])
  expect(await call('project_info')).toMatchObject({
    root,
    title: 'Demo',
    id: 'demo',
    entry: 'start',
    plugins: [{ id: 'vn', package: '@hoshigraph/plugin-std-vn' }],
    projectPlugins: [{ id: 'custom', file: 'plugins/custom.ts' }],
    logic: ['logic/routes.ts'],
    characters: ['mio'],
    scripts: ['scripts/ending.hoshi', 'scripts/main.hoshi'],
    presets: ['example'],
  })
  for (const [name, args, flags] of [
    ['list_commands', {}, ['docs', '--json']],
    ['get_command', { name: 'choice' }, ['docs', 'choice', '--json']],
  ] as const) {
    expect(`${JSON.stringify(await call(name, args))}\n`).toBe(
      (await hoshi(root, [...flags])).stdout,
    )
  }
  expect(
    await call('validate', { file: 'scripts/main.hoshi', text: '# start\n-> finish\n' }),
  ).toEqual({ ok: true, diagnostics: [] })
  expect(
    await call('validate', { file: 'scripts/extra.hoshi', text: '# extra\n-> finish\n' }),
  ).toMatchObject({ ok: true })
  expect(
    await call('validate', { file: 'scripts/main.hoshi', text: '# start\n\n\n-> absent\n' }),
  ).toMatchObject({
    diagnostics: [expect.objectContaining({ file: 'scripts/main.hoshi', line: 4 })],
  })
  expect(await read(root, 'scripts/main.hoshi')).toBe(main)
  expect((await readdir(path.join(root, 'scripts'))).sort()).toEqual(['ending.hoshi', 'main.hoshi'])
  expect(await call('check')).toMatchObject({
    ok: true,
    locks: expect.arrayContaining([{ file: 'scripts/ending.hoshi.lock', action: 'write' }]),
  })
  expect(`${JSON.stringify(await call('check'))}\n`).toBe(
    (await hoshi(root, ['check', '--json'])).stdout,
  )
  const run = await hoshi(root, [
    'run',
    '--headless',
    '--json',
    '--from',
    'start',
    '--choices',
    '1',
    '--seed',
    '12',
    '--preset',
    'example',
  ])
  for (const input of [{ choices: [1] }, { answers: [{ option: 0 }] }]) {
    const output = await call('run_headless', {
      ...input,
      from: 'start',
      preset: 'example',
      seed: 12,
    })
    expect(output).toMatchObject({ ok: true, ending: 'good' })
    expect(`${JSON.stringify(output)}\n`).toBe(run.stdout)
  }
})

it('returns structured argument and project errors and continues serving', async () => {
  const root = await project({ 'scripts/main.hoshi': '# start\n@end\n' })
  const { call } = await connect(root)
  for (const [tool, args] of [
    ['get_command', {}],
    ['get_command', { name: 'unknown' }],
    ['run_headless', { choices: [1], answers: [] }],
    ['run_headless', { preset: 'missing' }],
    ...[
      '/outside.hoshi',
      '../scripts/story.hoshi',
      'scripts/../../outside.hoshi',
      'data/file.hoshi',
      'scripts/a.ts',
      'scripts/..\\a.hoshi',
    ].map((file) => ['validate', { file, text: '# start\n@end\n' }] as const),
  ] as const)
    expect(await call(tool, args, true)).toMatchObject({ ok: false })
  // Diagnostics are normal results, as in the CLI's exit code 1.
  expect(await call('run_headless', { answers: [{ option: -1 }] })).toMatchObject({
    ok: false,
    diagnostics: [expect.objectContaining({ code: 'HS6044' })],
  })
  await write(root, 'characters/mio.yaml', 'sprite: [')
  expect(await call('check')).toMatchObject({
    ok: false,
    diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
  })
  for (const tool of ['layout', 'screenshot']) {
    expect(await call(tool)).toMatchObject({
      ok: false,
      diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
    })
  }
  await write(root, 'characters/mio.yaml', 'name: Mio')
  expect(await call('project_info')).toMatchObject({ ok: true, characters: ['mio'] })
})

it('keeps screenshot bytes in MCP image content and the report in structuredContent', async () => {
  const data = Buffer.from('fixture').toString('base64')
  const report = { ok: true, size: { w: 1280, h: 720 } }
  const image = { type: 'image', data, mimeType: 'image/png' }
  const server = createMcpServer(async () => ({ ...report, extraContent: [image] }))
  const client = new Client({ name: 'capture-test', version: '1' })
  const [left, right] = InMemoryTransport.createLinkedPair()
  await server.connect(left)
  await client.connect(right)
  try {
    const result = await client.callTool({ name: 'screenshot', arguments: {} })
    expect(result.structuredContent).toEqual(report)
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(report) }, image])
  } finally {
    await client.close()
    await server.close()
  }
})
