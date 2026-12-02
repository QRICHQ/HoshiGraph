import { Immer } from 'immer'
import { expect, it } from 'vitest'
import type { CommandDefinition, FunctionContext } from '../plugin/types'
import { Execution } from './core-ops'
import { type Fiber, initial } from './state'
import { end, lit, loadVm, node, options, program } from './test-support'
import { Transaction } from './transaction'
import { Vm } from './vm'

const say: CommandDefinition = { foreground: true, run: (c) => c.park(null), wake: (c) => c.done() }
function advance(vm: Vm): void {
  vm.input({ kind: 'go' })
  vm.advance(0)
}
it('marks dialogue only on completion, leaves unfinished saves unread and returns copies of ordered deduplicated initial marks', () => {
  const opts = options(
    program([node('a', 'p.say'), node('b', 'p.say'), end]),
    { 'p.say': say },
    { read: ['old', 'old', 'first'] },
  )
  const vm = Vm.start(opts)
  expect(vm.readIds()).toEqual(['old', 'first'])
  expect(vm.isRead('a')).toBe(false)
  const saved = vm.save()
  expect(saved).not.toHaveProperty('read')
  expect(vm.persistent).not.toHaveProperty('read')
  advance(vm)
  expect(vm.readIds()).toEqual(['old', 'first', 'a'])
  const ids = vm.readIds() as string[]
  ids.push('fake')
  expect(vm.isRead('fake')).toBe(false)
  expect(vm.rollback()).toBe(true)
  expect(vm.readIds()).toEqual(['old', 'first', 'a'])
  const restored = loadVm({ ...opts, read: vm.readIds() }, saved)
  expect(restored.readIds()).toEqual(vm.readIds())
  expect(restored.isRead('b')).toBe(false)
  expect(loadVm({ ...opts, read: [] }, saved).readIds()).toEqual([])
})
it('marks foreground Done from run or a background wake and leaves nonforeground Done unmarked', () => {
  const vm = Vm.start(
    options(
      program([
        node('instant', 'p.instant'),
        node('bg', 'p.bg'),
        node('plain', 'p.plain'),
        node('stay', 'p.say'),
        end,
      ]),
      {
        'p.instant': { foreground: true, run: (c) => c.done() },
        'p.bg': {
          foreground: true,
          run: (c) => c.detach(null, { wakeAfter: 1 }),
          wake: (c) => c.done(),
        },
        'p.plain': { run: (c) => c.done() },
        'p.say': say,
      },
    ),
  )
  expect(vm.readIds()).toEqual(['instant'])
  vm.advance(1)
  expect(vm.readIds()).toEqual(['instant', 'bg'])
})
it('marks list items on entry for any instruction and exposes the mark to the next callback and mount', () => {
  const seen: boolean[] = []
  const vm = Vm.start(
    options(
      program([
        node(
          'choice',
          'p.choice',
          {},
          {
            items: [
              { id: 'item', label: lit('one'), body: [node('child', 'p.say')], src: end.src },
            ],
          },
        ),
        end,
      ]),
      {
        'p.choice': {
          run: (c) => c.enterItem('item'),
          wake(c) {
            seen.push(c.isRead('item'))
            return c.done()
          },
          mount(c) {
            seen.push(c.isRead('item'))
          },
        },
        'p.say': say,
      },
    ),
  )
  expect(vm.isRead('item')).toBe(true)
  advance(vm)
  expect(seen).toEqual([true, true])
  expect(vm.readIds()).toEqual(['item', 'child'])
})
it('exposes new read marks to function ctx within the same step without leaking uncommitted marks', () => {
  let captured: FunctionContext | undefined
  const opts = options(
    program([node('done', 'p.done'), node('pending', 'p.done'), end]),
    { 'p.done': { foreground: true, run: (c) => c.done() } },
    {
      functions: {
        check: {
          minArgs: 0,
          call(c) {
            captured = c
            return c.isRead('done') && c.isRead('old')
          },
        },
      },
    },
  )
  const base = initial(opts)
  base.state.fibers = [
    {
      id: 'f1',
      kind: 'main',
      epoch: 0,
      effectsUntil: 0,
      frames: [{ label: 'start', locals: {}, path: [{ node: 'done', sig: 'done' }] }],
    },
  ]
  base.state.foreground = ['f1']
  base.state.seq = 1
  const immer = new Immer({ autoFreeze: true }),
    tx = new Transaction(immer, base, true)
  const execution = new Execution(
    {
      settings: () => ({}),
      options: opts,
      immer,
      count() {},
      callback: (fn) => fn(),
      stale() {},
      uiEmit() {},
      isRead: (id) => id === 'old',
    },
    tx,
    tx.draft.state.fibers[0] as Fiber,
  )
  execution.run()
  expect(execution.env(execution.site, 'read').fn('check')?.call([])).toBe(true)
  expect(execution.reads.has('done')).toBe(true)
  expect(() => captured?.isRead('done')).toThrow(expect.objectContaining({ code: 'HS6024' }))
  tx.discard()
  expect(base.state.fibers[0]?.frames[0]?.path[0]?.node).toBe('done')
})
it('discards read marks with the transaction when a return fails in the same step as completion', () => {
  const vm = Vm.start(
    options(program([node('bad', 'p.done')]), {
      'p.done': { foreground: true, run: (c) => c.done() },
    }),
  )
  expect(vm.diagnostic?.code).toBe('HS6030')
  expect(vm.readIds()).toEqual([])
})
it('marks interrupted dialogue only after the handler finishes and the rerun completes', () => {
  const vm = Vm.start(
    options(
      program([
        node(
          'bg',
          'p.bg',
          {},
          {
            handlers: [
              {
                id: 'h',
                event: 'fire',
                args: [],
                mods: [{ name: 'interrupt' }],
                body: [node('handler', 'p.say')],
                src: end.src,
              },
            ],
          },
        ),
        node('main', 'p.say'),
        end,
      ]),
      { 'p.bg': { run: (c) => c.detach(null) }, 'p.say': say },
    ),
  )
  const target = vm.state.fibers.find((f) => f.kind === 'background')?.frames[0]?.path[0]
    ?.instance as string
  vm.input({ kind: 'event', target, name: 'fire', args: [] })
  vm.advance(0)
  expect(vm.isRead('main')).toBe(false)
  advance(vm)
  expect(vm.isRead('main')).toBe(false)
  advance(vm)
  expect(vm.readIds()).toEqual(['handler', 'main'])
})
it('reads committed marks through the read-only function ctx during scheduler matching', () => {
  let probes = 0
  const vm = Vm.start(
    options(
      program([
        node(
          'block',
          'p.block',
          {},
          {
            handlers: [
              {
                id: 'h',
                event: 'fire',
                args: [],
                mods: [{ name: 'if', arg: { call: 'seen', args: [] } }],
                body: [],
                src: end.src,
              },
            ],
          },
        ),
        end,
      ]),
      {
        'p.block': { run: (c) => c.park(null), wake: (c) => c.park(null) },
      },
      {
        read: ['old'],
        functions: {
          seen: {
            minArgs: 0,
            call(c) {
              probes++
              return c.isRead('old')
            },
          },
        },
      },
    ),
  )
  vm.input({
    kind: 'event',
    target: vm.state.fibers[0]?.frames[0]?.path[0]?.instance as string,
    name: 'fire',
    args: [],
  })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
  expect(probes).toBeGreaterThan(0)
})
