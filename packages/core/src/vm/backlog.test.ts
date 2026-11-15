import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import type { Prompt } from './state'
import { end, loadVm, node, options, program } from './test-support'
import { Vm } from './vm'

const next = { kind: 'next' }
const say: CommandDefinition = {
  foreground: true,
  run: (ctx) => ctx.park(null),
  wake: (ctx) => ctx.done(),
  prompt: (ctx) => ({ kind: 'say', show: { tick: ctx.now }, default: next }),
}
const setup = (command = say, rollback = 200) => ({
  ...options(program([node('a', 'p.say'), node('b', 'p.say'), node('c', 'p.say'), end]), {
    'p.say': command,
  }),
  rollback,
})
function go(vm: Vm, input = next) {
  vm.input(input)
  vm.advance(0)
}
it('returns live current prompts, captured departures, and only entries through the cursor', () => {
  const vm = Vm.start(setup())
  vm.advance(10)
  expect(vm.backlog()).toEqual([
    { prompt: { kind: 'say', show: { tick: 10 }, default: next }, exit: null },
  ])
  go(vm)
  vm.advance(20)
  go(vm)
  expect(vm.backlog().map((entry) => entry.prompt?.show)).toEqual([
    { tick: 10 },
    { tick: 30 },
    { tick: 30 },
  ])
  expect(vm.backlog()[0]?.exit).toEqual({ kind: 'input', input: next })
  expect(vm.rollback(2)).toBe(true)
  expect(vm.backlog()).toHaveLength(1)
  expect(vm.backlog()[0]?.exit).toBeNull()
  vm.advance(50)
  go(vm)
  expect(vm.history.forward).toBe(1)
  expect(vm.backlog()[0]?.prompt?.show).toEqual({ tick: 50 })
  go(vm)
  expect(vm.backlog()[1]?.prompt?.show).toEqual({ tick: 50 })
  vm.rollback(2)
  go(vm, { kind: 'different' })
  expect(vm.history.forward).toBe(0)
  expect(vm.backlog()).toHaveLength(2)
  expect(vm.backlog()[0]?.exit).toEqual({ kind: 'input', input: { kind: 'different' } })
  const copy = vm.backlog()
  if (copy[0]?.prompt) copy[0].prompt.kind = 'mutated'
  expect(vm.backlog()[0]?.prompt?.kind).toBe('say')
})
it('refreshes prompts after rollforward replaces a previously captured state', () => {
  const vm = Vm.start(setup())
  go(vm)
  go(vm)
  vm.rollback(2)
  vm.advance(70)
  go(vm)
  vm.rollback()
  vm.rollforward()
  go(vm)
  expect(vm.backlog()[1]?.prompt?.show).toEqual({ tick: 70 })
})
it('uses rollback capacity and starts a fresh backlog at the loaded interaction', () => {
  const opts = setup(say, 2)
  const vm = Vm.start(opts)
  go(vm)
  go(vm)
  expect(vm.backlog()).toHaveLength(2)
  const loaded = loadVm(opts, vm.save())
  expect(loaded.prompt()?.node.id).toBe('c')
  expect(loaded.backlog()).toEqual([{ prompt: loaded.prompt()?.prompt, exit: null }])
  loaded.advance(7)
  expect(loaded.backlog()).toEqual([{ prompt: loaded.prompt()?.prompt, exit: null }])
  expect(loaded.backlog()[0]?.prompt?.show).toEqual({ tick: 7 })
  expect(Vm.start(setup(say, 0)).backlog()).toEqual([])
})
it.each(['throws', 'invalid', 'mutation'] as const)(
  'isolates %s during capture without halting or changing state',
  (failure) => {
    let fail = true
    const vm = Vm.start(
      setup({
        ...say,
        prompt(ctx) {
          if (fail) {
            if (failure === 'throws') throw new Error('Broken prompt')
            if (failure === 'mutation') (ctx as unknown as { update(): void }).update()
            return { kind: 'say', ready: -1 }
          }
          return { kind: 'say' }
        },
      }),
    )
    // The live entry is read with the broken prompt too.
    expect(vm.backlog().at(-1)?.prompt).toBeNull()
    go(vm)
    fail = false
    expect(vm.status).toBe('running')
    expect(vm.backlog()[0]?.prompt).toBeNull()
    expect(vm.state.vars).toEqual({})
  },
)
it('multi-step rollback mounts only the target and invalid steps change nothing', () => {
  const mounts: string[] = [],
    unmounts: string[] = []
  const vm = Vm.start(
    setup({
      ...say,
      mount: (ctx) => {
        mounts.push(ctx.node.id)
      },
      unmount: (ctx) => {
        unmounts.push(ctx.node.id)
      },
    }),
  )
  go(vm)
  go(vm)
  mounts.length = 0
  unmounts.length = 0
  const state = vm.state
  for (const steps of [0, -1, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 3]) {
    expect(vm.rollback(steps)).toBe(false)
    expect(vm.state).toBe(state)
  }
  expect(mounts).toEqual([])
  expect(unmounts).toEqual([])
  expect(vm.rollback(2)).toBe(true)
  expect(mounts).toEqual(['a'])
  expect(unmounts).toHaveLength(1)
  expect(vm.prompt()?.node.id).toBe('a')
})
it.each([-1, 0.5, NaN, Infinity, '1', null])('rejects invalid ready %s with HS6045', (ready) => {
  const vm = Vm.start(setup({ ...say, prompt: () => ({ kind: 'say', ready }) as Prompt }))
  expect(() => vm.prompt()).toThrow(expect.objectContaining({ code: 'HS6045' }))
})
it.each([0, 5])('accepts ready tick %s', (ready) => {
  const vm = Vm.start(setup({ ...say, prompt: () => ({ kind: 'say', ready }) }))
  expect(vm.prompt()?.prompt?.ready).toBe(ready)
})

it('preserves the loaded interaction snapshot across time and queued input', () => {
  const opts = setup()
  const original = Vm.start(opts)
  original.advance(42)
  const vm = loadVm(opts, original.save())
  const restored = vm.state
  expect(vm.backlog()).toEqual([{ prompt: vm.prompt()?.prompt, exit: null }])
  vm.advance(10)
  go(vm)
  expect(vm.rollback()).toBe(true)
  expect(vm.state).toBe(restored)
  expect(vm.state.queue).toEqual([])
})
it('captures the prompt before a timer changes state', () => {
  const vm = Vm.start(
    setup({
      ...say,
      run: (ctx) => ctx.park(null, { wakeAfter: 10 }),
      wake(ctx) {
        ctx.update('vars', (vars) => {
          vars.changed = true
        })
        return ctx.done()
      },
      prompt: (ctx) => ({
        kind: 'say',
        show: { changed: ctx.vars.changed === true, tick: ctx.now },
      }),
    }),
  )
  vm.advance(10)
  expect(vm.backlog()[0]).toEqual({
    prompt: { kind: 'say', show: { changed: false, tick: 10 } },
    exit: { kind: 'timer' },
  })
})
it('captures event departures before handlers run and cancellation before callbacks', () => {
  const handler = {
    id: 'h',
    event: 'fire',
    args: [],
    body: [node('inside', 'p.say')],
    src: end.src,
  }
  const vm = Vm.start(
    options(program([node('event', 'p.event', {}, { handlers: [handler] }), end]), {
      'p.say': say,
      'p.event': { ...say, events: { fire: {} }, prompt: () => ({ kind: 'event' }) },
    }),
  )
  vm.input({ kind: 'event', target: vm.prompt()?.instance ?? '', name: 'fire', args: [] })
  vm.advance(0)
  expect(vm.backlog()[0]).toEqual({
    prompt: { kind: 'event' },
    exit: { kind: 'event', name: 'fire', args: [] },
  })

  let cancelled = false
  const cancelledVm = Vm.start(
    options(
      program([
        node('bg', 'p.bg', {}, { handlers: [{ ...handler, mods: [{ name: 'interrupt' }] }] }),
        node('line', 'p.say'),
        end,
      ]),
      {
        'p.bg': { events: { fire: {} }, run: (ctx) => ctx.detach(null) },
        'p.say': {
          ...say,
          prompt: () => ({ kind: 'say', show: cancelled }),
          cancel: () => {
            cancelled = true
          },
        },
      },
    ),
  )
  const bg = cancelledVm.state.fibers
    .flatMap((fiber) => fiber.frames.flatMap((frame) => frame.path))
    .find((act) => act.node === 'bg')?.instance
  cancelledVm.input({ kind: 'event', target: bg ?? '', name: 'fire', args: [] })
  cancelledVm.advance(0)
  expect(cancelledVm.backlog()[0]).toEqual({
    prompt: { kind: 'say', show: false },
    exit: { kind: 'cancel' },
  })
  expect(cancelled).toBe(true)
})
