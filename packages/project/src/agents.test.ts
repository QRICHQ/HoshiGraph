import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { generateAgentsBlock, updateAgents } from './agents'
import { loadProject } from './project'
import { plugin, tempProject, write } from './test-support'

async function fixture() {
  const { root } = await tempProject()
  const fragment = 'One paragraph.  \r\n\r\n    Indented material.\r\n'
  await write(root, 'hoshi.config.ts', "export default {plugins: ['second','first']}")
  for (const id of ['second', 'first']) {
    await plugin(root, id, {
      runtime: `export default {id:'${id}', setup(api) {
      api.command('common', {ai:{description:'A shared name.'}, run(ctx) {return ctx.done()}})
      api.command('${id}', {ai:{description:'First line.\\nSecond line.', pitfalls:['Watch the clock.']}, args:{side:{type:'enum', values:['left','right'], positional:0}}, run(ctx) {return ctx.done()}})
      api.fn('value', {minArgs:1, maxArgs:2, call(){return 1}})
      api.motion('${id}_hop', {duration: 100, sample: () => ({})})
      api.motion('wave', {})
      api.transition('${id}_wipe', {})
    }}`,
    })
    await write(root, `node_modules/${id}/AGENTS.fragment.md`, fragment)
  }
  await write(root, 'logic/routes.ts', 'export function unlocked(flag) { return flag }')
  await write(
    root,
    'characters/mio.yaml',
    'name: Mio\nsprite:\n  groups:\n    pose: [wave, rest]\n    mood: [smile]\n',
  )
  const loaded = await loadProject(root)
  expect(loaded.diagnostics).toEqual([])
  if (!loaded.project) throw new Error('Missing project')
  return { root, project: loaded.project, fragment }
}

it('renders the same sorted catalog, character groups and verbatim plugin fragments on each call', async () => {
  const { project, fragment } = await fixture()
  const block = generateAgentsBlock(project)
  expect(generateAgentsBlock({ ...project, plugins: project.plugins.toReversed() })).toBe(block)
  // Headings outside fenced code; the syntax example contains `## local` labels.
  expect(block.replace(/^```[\s\S]*?^```$/gm, '').match(/^## .+$/gm)).toEqual(
    [
      'Workflow',
      'Project layout',
      'Syntax quick reference',
      'Commands',
      'Functions',
      'Characters',
      'Names',
      'Pitfalls',
    ].map((h) => `## ${h}`),
  )
  expect(block).toContain('Prefer a global label and a line number')
  expect(block).toContain('Never edit, restore or delete lock files by hand')
  expect(block).toContain(
    '- Motions (`~name` on dialogue, `{~name}` in text): `first.wave` (not animated yet), `first_hop`, `second.wave` (not animated yet), `second_hop`.',
  )
  expect(block).toContain('- Transitions (`with name(duration)`): `first_wipe`, `second_wipe`.')
  expect(block).not.toContain('`@common`')
  expect(block).toContain(
    '`@first` · `first.first` — First line. Second line. Values: side: left | right.',
  )
  expect(block.indexOf('first.common')).toBeLessThan(block.indexOf('second.common'))
  expect(block).toContain('1..2 arguments, read')
  expect(block).toContain('`unlocked` (logic/routes.ts) — 1..many arguments, read')
  expect(block).toContain('`mio` — Mio · mood (smile), pose (rest, wave)')
  expect(block).toContain('### first\n\n- `first.first` — Watch the clock.')
  expect(block).toContain(
    `### first/AGENTS.fragment.md\n\nThird-party reference material:\n\n${fragment}`,
  )
  expect(block.indexOf('first/AGENTS.fragment.md')).toBeLessThan(
    block.indexOf('second/AGENTS.fragment.md'),
  )
})

it('appends to unmarked notes and preserves both handwritten regions and an existing CLAUDE.md', async () => {
  const { root, project } = await fixture()
  const notes = '\uFEFF# Notes\r\nCustom text.'
  await write(root, 'AGENTS.md', notes)
  await write(root, 'CLAUDE.md', 'Custom instructions.')
  expect(await updateAgents(project, 'sync')).toEqual([])
  const file = path.join(root, 'AGENTS.md')
  const block = generateAgentsBlock(project)
  expect(await readFile(file, 'utf8')).toBe(`${notes}\n\n${block}\n`)
  const old = block.replace(/## Workflow[\s\S]*## Pitfalls/, 'old')
  const tail = '\r\nAnother handwritten section.\r\n'
  await write(root, 'AGENTS.md', notes + old + tail)
  expect(await updateAgents(project, 'sync')).toEqual([])
  expect(await readFile(file, 'utf8')).toBe(notes + block + tail)
  const before = await stat(file, { bigint: true })
  expect(await updateAgents(project, 'sync')).toEqual([])
  expect((await stat(file, { bigint: true })).mtimeNs).toBe(before.mtimeNs)
  expect(await readFile(path.join(root, 'CLAUDE.md'), 'utf8')).toBe('Custom instructions.')
})

it('rejects missing, reversed and repeated markers without writing either file', async () => {
  const { project, root } = await fixture()
  const start = '<!-- hoshi:generated:start -->',
    end = '<!-- hoshi:generated:end -->'
  for (const notes of [start, end, end + start, start + start + end, start + end + end]) {
    await write(root, 'AGENTS.md', notes)
    expect(await updateAgents(project, 'sync')).toMatchObject([
      { code: 'HS5304', severity: 'error' },
    ])
    expect(await readFile(path.join(root, 'AGENTS.md'), 'utf8')).toBe(notes)
    await expect(stat(path.join(root, 'CLAUDE.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  }
})
