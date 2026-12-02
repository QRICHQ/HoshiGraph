import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import { copy } from './state'
import { end, node, options, program } from './test-support'
import { Vm } from './vm'

const say: CommandDefinition = { foreground: true, run: (c) => c.park(null), wake: (c) => c.done() }
function go(vm: Vm): void {
  vm.input({ kind: 'go' })
  vm.advance(0)
}
function target(vm: Vm, id: string): string {
  return vm.state.fibers
    .flatMap((f) => f.frames.flatMap((f) => f.path))
    .find((a) => a.node === id && a.instance)?.instance as string
}
function fire(vm: Vm, id: string, args: string[] = []): void {
  vm.input({ kind: 'event', target: target(vm, id), name: 'fire', args })
  vm.advance(0)
}
it.each([false, true])(
  'restores the full lock stack when rolling backward and forward across a background handler with interrupt=%s',
  (interrupt) => {
    let runs = 0,
      cancels = 0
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
                  mods: interrupt ? [{ name: 'interrupt' }] : [],
                  body: [node('h1', 'p.say'), node('h2', 'p.say')],
                  src: end.src,
                },
              ],
            },
          ),
          node('a', 'p.say'),
          node('b', 'p.say'),
          end,
        ]),
        {
          'p.bg': { run: (c) => c.detach(null, { wakeAfter: 100 }), wake: (c) => c.park(null) },
          'p.say': {
            ...say,
            run(c) {
              runs++
              return c.park(null)
            },
            cancel() {
              cancels++
            },
          },
        },
      ),
    )
    const a = copy(vm.save().state)
    fire(vm, 'bg')
    if (!interrupt) go(vm)
    expect(vm.state.foreground).toHaveLength(2)
    const h1 = copy(vm.save().state)
    go(vm)
    const h2 = copy(vm.save().state)
    expect(vm.rollback()).toBe(true)
    expect(vm.state).toEqual(h1)
    expect(vm.rollback()).toBe(true)
    expect(vm.state).toEqual(a)
    const before = runs
    expect(vm.rollforward()).toBe(true)
    expect(vm.state).toEqual(h1)
    expect(vm.rollforward()).toBe(true)
    expect(vm.state).toEqual(h2)
    expect(runs).toBe(before)
    expect(cancels).toBe(interrupt ? 1 : 0)
    go(vm)
    expect(vm.state.foreground).toHaveLength(1)
    expect(vm.diagnostic).toBeUndefined()
  },
)
it('compares inline event departures with prior reasons and preserves the original wait data when rolling back across the handler', () => {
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
                args: [{ wildcard: true }],
                body: [node('h1', 'p.say'), node('h2', 'p.say')],
                src: end.src,
              },
            ],
          },
        ),
        end,
      ]),
      {
        'p.say': say,
        'p.block': {
          foreground: true,
          run: (c) => c.park({ token: 7 }),
          wake: (c, data) => c.park(data),
        },
      },
    ),
  )
  const block = copy(vm.save().state)
  fire(vm, 'block', ['one'])
  const handler = copy(vm.save().state)
  go(vm)
  vm.rollback()
  vm.rollback()
  expect(vm.state).toEqual(block)
  expect(vm.history.forward).toBe(2)
  fire(vm, 'block', ['one'])
  expect(vm.state).toEqual(handler)
  expect(vm.history).toEqual({ back: 1, forward: 1 })
  vm.rollback()
  fire(vm, 'block', ['different'])
  expect(vm.history.forward).toBe(0)
  go(vm)
  go(vm)
  expect(vm.state.fibers[0]?.frames[0]?.path[0]?.wait).toEqual({ kind: 'park', data: { token: 7 } })
})
it('records cancel when an inline event cancels dialogue and preserves existing future history when cancellation fails', () => {
  let fail = false
  const vm = Vm.start(
    options(
      program([
        node(
          'outer',
          'p.outer',
          {},
          {
            body: [node('a', 'p.say')],
            handlers: [
              {
                id: 'h',
                event: 'fire',
                args: [],
                body: [node('h1', 'p.say'), node('h2', 'p.say')],
                src: end.src,
              },
            ],
          },
        ),
        end,
      ]),
      {
        'p.outer': { run: (c) => c.enterBody() },
        'p.say': {
          ...say,
          cancel() {
            if (fail) throw Error('cancel')
          },
        },
      },
    ),
  )
  const initial = copy(vm.save().state)
  fire(vm, 'outer')
  go(vm)
  vm.rollback()
  vm.rollback()
  expect(vm.state).toEqual(initial)
  expect(vm.history.forward).toBe(2)
  fail = true
  fire(vm, 'outer')
  expect(vm.status).toBe('halted')
  expect(vm.history.forward).toBe(2)
  // The failed cancellation did not depart from the original interaction point.
  expect(vm.rollforward()).toBe(true)
  expect(vm.status).toBe('running')
  expect(vm.history.forward).toBe(1)
})
