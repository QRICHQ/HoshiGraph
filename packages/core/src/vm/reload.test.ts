import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import { reloadVm } from './reload'
import type { SaveData } from './save'
import { end, node, options, program, set } from './test-support'
import { Vm } from './vm'

const commands: Record<string, CommandDefinition> = {
  'p.say': { foreground: true, args: { text: { type: 'text' } }, run: (ctx) => ctx.park(null) },
}
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing test fixture')
  return value
}
const say = (id: string, text = id) => node(id, 'p.say', { text: { lit: text } })

it('accepts source lines separately from VM options for reload report positions', () => {
  const old = program([
    node(
      'a',
      'p.say',
      { text: { lit: 'Hello' } },
      {
        src: { f: 0, s: 13, e: 20 },
      },
    ),
  ])
  const vm = Vm.start(options(old, commands))
  const result = reloadVm(old, options(old, commands), vm.save(), { 'test.hoshi': [0, 10] })
  expect(result.report.at).toEqual({ label: 'start', file: 'test.hoshi', line: 2, col: 4 })
  expect(reloadVm(old, options(old, commands), vm.save()).report.at).toEqual({
    label: 'start',
    file: 'test.hoshi',
  })
  vm.dispose()
  result.vm.dispose()
})
function running(body = [say('a'), say('b'), end]) {
  const old = program(body, { score: 1, removed: 7 })
  const vm = Vm.start(options(old, commands))
  return { old, save: vm.save() }
}
it.each(['text', 'later'] as const)(
  'restores %s edits exactly and retains removed variables',
  (mode) => {
    const { old, save } = running()
    const next = structuredClone(old)
    delete next.state.removed
    next.state.added = 4
    if (mode === 'text')
      required(required(next.labels.start).body[0]).args.text = { lit: 'Changed text' }
    else required(next.labels.start).body.splice(1, 0, say('new'))
    const result = reloadVm(old, options(next, commands), save)
    expect(result.report.how).toBe('exact')
    expect(result.vm.state.vars).toEqual({ score: 1, removed: 7, added: 4 })
    expect(result.vm.history).toEqual({ back: 0, forward: 0 })
    expect(result.report.load.vars).toEqual({ added: ['added'], dropped: [] })
    const regular = Vm.load(options(next, commands), save)
    expect(regular.report.vars.dropped).toEqual(['removed'])
  },
)
it('stops before the first surviving OLD sibling, ignoring inserted and reordered new nodes', () => {
  const { old, save } = running([say('a'), set('b', 'score', { lit: 5 }), say('c'), end])
  const next = program([say('inserted'), say('c'), set('b', 'score', { lit: 5 }), end], {
    score: 0,
  })
  const result = reloadVm(old, options(next, commands), save)
  expect(result.report.how).toBe('successor')
  expect(result.vm.state.fibers[0]?.frames[0]?.path).toEqual([{ node: 'b', sig: 'b' }])
  expect(result.vm.state.vars.score).toBe(1)
  result.vm.advance(0)
  expect(result.vm.state.vars.score).toBe(5)
  expect(result.report.load.issues[0]?.reason).toBe('node')
})
it('completes a deleted last child without replaying the container', () => {
  const parent = node(
    'block',
    'core.if',
    {},
    { branches: [{ id: 'yes', cond: { lit: true }, body: [say('a')], src: { f: 0, s: 1, e: 2 } }] },
  )
  const { old, save } = running([parent, say('after'), end])
  const next = structuredClone(old)
  required(required(required(next.labels.start).body[0]).branches?.[0]).body = []
  const result = reloadVm(old, options(next, commands), save)
  expect(result.report.how).toBe('successor')
  expect(result.vm.state.fibers[0]?.frames[0]?.path).toHaveLength(1)
  result.vm.advance(0)
  expect(result.vm.waiting()?.node?.id).toBe('after')
})
it('restarts the label when a current block signature changes', () => {
  const { old, save } = running()
  const next = structuredClone(old)
  required(required(next.labels.start).body[0]).sig = 'different'
  const result = reloadVm(old, options(next, commands), save)
  expect(result.report).toMatchObject({
    how: 'label-restart',
    load: { issues: [{ reason: 'sig' }] },
  })
  expect(result.vm.state.vars.removed).toBe(7)
})
it('fully restarts when the active label is deleted without a rename', () => {
  const { old, save } = running()
  const next = program([say('entry'), end])
  next.labels.new = { ...required(next.labels.start), name: 'new' }
  delete next.labels.start
  const result = reloadVm(old, options(next, commands, { entry: 'new' }), save)
  expect(result.report.how).toBe('full-restart')
  expect(result.vm.waiting()?.label).toBe('new')
  expect(result.vm.state.vars).toEqual({})
})
it('uses a new plugin mount and reports a full restart when it throws', () => {
  const { old, save } = running()
  let mounts = 0
  const next = {
    ...commands,
    'p.say': {
      ...required(commands['p.say']),
      mount() {
        if (++mounts === 1) throw new Error('Incompatible parked data')
      },
    },
  }
  const result = reloadVm(old, options(old, next), save)
  expect(result.report.how).toBe('full-restart')
  expect(result.report.reason).toContain('Incompatible parked data')
  expect(result.vm.status).toBe('running')
  expect(mounts).toBe(2)
})
it('does not mutate the supplied save and migrates only once during successor resolution', () => {
  const { old, save } = running()
  const data = structuredClone(save) as SaveData
  data.game = { id: 'game', version: '1' }
  const original = structuredClone(data)
  const next = program([say('b'), end])
  let calls = 0
  const result = reloadVm(
    old,
    options(next, commands, {
      game: { id: 'game', version: '2' },
      migrate(save) {
        calls++
        return save
      },
    }),
    data,
  )
  expect(result.report.how).toBe('successor')
  expect(result.report.load.migrated).toEqual({ from: '1', to: '2' })
  expect(calls).toBe(1)
  expect(data).toEqual(original)
})

it('does not treat a node moved into another container as a deletion', () => {
  const { old, save } = running()
  const next = program([
    node(
      'container',
      'core.if',
      {},
      {
        branches: [{ id: 'yes', cond: { lit: true }, body: [say('a')], src: { f: 0, s: 0, e: 1 } }],
      },
    ),
    say('b'),
    end,
  ])
  expect(reloadVm(old, options(next, commands), save).report.how).toBe('label-restart')
})
it('mounts updated text at the exact position without re-running the command', () => {
  const { old, save } = running()
  const next = structuredClone(old)
  required(required(next.labels.start).body[0]).args.text = { lit: 'Fresh text' }
  let text: unknown
  let runs = 0
  const result = reloadVm(
    old,
    options(next, {
      'p.say': {
        ...required(commands['p.say']),
        run(ctx) {
          runs++
          return ctx.park(null)
        },
        mount(ctx) {
          text = ctx.args.text
        },
      },
    }),
    save,
  )
  expect(result.report.how).toBe('exact')
  expect(JSON.stringify(text)).toContain('Fresh text')
  expect(runs).toBe(0)
})
