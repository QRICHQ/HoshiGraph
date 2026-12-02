import type { PluginDefinition } from '@hoshigraph/core'
import { expect, it } from 'vitest'
import { checkReplay, checkSaveRoundTrip, runHeadless } from './index'

const plugin: PluginDefinition = {
  id: 'p',
  setup(api) {
    api.command('say', {
      foreground: true,
      run: (ctx) => ctx.park(null),
      wake: (ctx) => ctx.done(),
      prompt: () => ({ kind: 'say', show: 'hello', default: { kind: 'next' } }),
    })
    api.command('choice', {
      foreground: true,
      run: (ctx) => ctx.park(null),
      wake(ctx, data, signal) {
        if (signal.kind === 'input') {
          ctx.update('vars', (vars) => {
            vars.selected = signal.input.index ?? null
          })
          return ctx.done()
        }
        return ctx.park(data)
      },
      prompt: () => ({
        kind: 'choice',
        options: [0, 1].map((index) => ({
          label: String(index),
          input: { kind: 'choice', index },
        })),
      }),
    })
    api.command('event', {
      foreground: true,
      events: { click: {} },
      body: 'clauses',
      run: (ctx) => ctx.park(null),
      wake: (ctx) => ctx.done(),
      prompt: () => ({ kind: 'event' }),
    })
    api.command('timer', {
      foreground: true,
      run: (ctx) => ctx.park(null, { wakeAfter: 5 }),
      wake: (ctx) => ctx.done(),
      prompt: () => ({ kind: 'timer' }),
    })
  },
}
const script =
  '#start\n@p.say\n@p.choice\n@p.say\n@p.choice\n@p.say\n@p.choice\n@p.event\n  @on click\n    @resolve\n@p.timer\n@p.timer\n@end good\n'
it('render probe captures slots and stage output and disposes before loading a save', () => {
  const trace: string[] = []
  const game = runHeadless(
    {
      script: '# start\n@p.pause\n@end',
      definitions: { hina: { sprite: { type: 'single', root: 'hina' } } },
      plugins: [
        {
          id: 'p',
          setup(api) {
            api.view({
              stage: (v) => [
                { key: 'hina', src: v.definitions.characters.hina?.sprite?.root ?? '', x: 0, y: 0 },
              ],
            })
            api.command('pause', {
              run: (ctx) => ctx.park(null),
              mount(ctx) {
                trace.push('mount')
                ctx.ui.mount('slot', () => 'hello')
              },
              unmount() {
                trace.push('unmount')
              },
            })
          },
        },
      ],
    },
    { render: true },
  )
  expect(game.frame().stage.nodes[0]?.key).toBe('p/hina')
  expect(game.frame().ui.map((slot) => slot.props)).toEqual(['hello'])
  const previous = game.vm,
    save = game.vm.save()
  game.load(save)
  expect(trace).toEqual(['mount', 'unmount', 'mount'])
  expect(() => previous.prompt()).toThrow(expect.objectContaining({ code: 'HS6051' }))
  expect(game.frame().ui).toHaveLength(1)
  game.dispose()
  expect(trace.at(-1)).toBe('unmount')
  const headless = runHeadless({ script: '# start\n@p.say\n@end', plugins: [plugin] })
  expect(() => headless.frame()).toThrow('render: true')
})

it('exercises all advanceUntil forms and choose/answer/input/emit/wait/last/transcript/ending on an inline script', () => {
  const game = runHeadless({ script, plugins: [plugin] })
  expect(game.ending).toBeUndefined()
  expect(game.last('say')).toEqual({ kind: 'say', show: 'hello' })
  expect(game.advanceUntil('choice').prompt?.kind).toBe('choice')
  expect(game.last('say')).toEqual({ kind: 'say', show: 'hello' })
  game.choose(1)
  expect(game.state.vars.selected).toBe(1)
  expect(game.advanceUntil('p.choice').node.op).toBe('p.choice')
  game.answer({ option: 0 })
  expect(game.state.vars.selected).toBe(0)
  expect(game.advanceUntil((site) => site.prompt?.kind === 'choice').prompt?.kind).toBe('choice')
  game.input({ kind: 'choice', index: 1 })
  expect(game.advanceUntil().prompt?.kind).toBe('event')
  game.emit('click')
  expect(game.prompt()?.prompt?.kind).toBe('timer')
  game.wait('next')
  game.wait(5)
  expect(game.status).toBe('ended')
  expect(game.ending).toBe('good')
  expect(game.transcript).toHaveLength(9)
  expect(game.transcript[6]?.answer).toEqual({ emit: { name: 'click', args: [] } })
  expect(game.transcript[6]?.input).toMatchObject({ kind: 'event', name: 'click' })
  expect(game.recording().entries.some((e) => e.op === 'input' && e.input.kind === 'event')).toBe(
    true,
  )
  expect(checkReplay(game).ok).toBe(true)
  expect(game.replay().ok).toBe(true)
  expect(() => game.emit('click')).toThrow('no current prompt')
  expect(() => game.advanceUntil()).toThrow(/ended at/)
  expect(game.last('missing')).toBeUndefined()
})
it('delegates drive and checkSaveRoundTrip to their core implementations', () => {
  const setup = { script: '#start\n@p.say\n@p.choice\n@end good\n', plugins: [plugin] }
  const game = runHeadless(setup)
  expect(game.drive([{ option: 1 }])).toMatchObject({ outcome: 'ended', ending: 'good' })
  expect(game.transcript).toHaveLength(2)
  expect(checkSaveRoundTrip(setup, [{ option: 1 }])).toEqual({ ok: true, points: 2, failures: [] })
  expect(checkSaveRoundTrip(setup, [{ option: 0 }], { at: [1] }).points).toBe(1)
})
it('lists each compilation error, registration failure, service problem and registry problem', () => {
  expect(() => runHeadless({ script: '#start\n@unknown\n@end\n', plugins: [] })).toThrow(
    /main\.hoshi:2:\d+ HS\d+ /,
  )
  expect(() =>
    runHeadless({
      script: '#start\n@end\n',
      plugins: [
        {
          id: 'bad',
          setup() {
            throw new Error('boom')
          },
        },
      ],
    }),
  ).toThrow(/plugin bad:.*boom/)
  expect(() =>
    runHeadless({
      script: '#start\n@end\n',
      plugins: [
        {
          id: 'needs',
          setup(api) {
            api.use('missing')
          },
        },
      ],
    }),
  ).toThrow(/plugin needs:.*missing/)
  expect(() =>
    runHeadless({
      script: '#start\n@end\n',
      plugins: [
        {
          id: 'reserved',
          setup(api) {
            api.fn('len', { minArgs: 1, call: () => 1 })
          },
        },
      ],
    }),
  ).toThrow(/plugin reserved: HS2148/)
  expect(() =>
    runHeadless({ script: '#start\n@unknown\n@end\n', plugins: [plugin, plugin] }),
  ).toThrow(/plugin p:.*duplicate-plugin[\s\S]*main.hoshi:2:/)
})
it('registers dependencies in the supplied order', () => {
  const order: string[] = []
  const provider: PluginDefinition = {
    id: 'provider',
    setup(api) {
      order.push('provider')
      api.provide('svc', { read: () => 1 })
    },
  }
  const consumer: PluginDefinition = {
    id: 'consumer',
    setup(api) {
      order.push('consumer')
      api.use('svc')
    },
  }
  const plugins = [
    { definition: provider, provides: ['svc'] },
    { definition: consumer, dependsOn: ['provider'] },
  ]
  runHeadless({ script: '#start\n@end\n', plugins })
  expect(order).toEqual(['provider', 'consumer'])
  expect(() => runHeadless({ script: '#start\n@end\n', plugins: [...plugins].reverse() })).toThrow(
    /plugin consumer:.*missing/,
  )
})
it('detects replay divergence from a module-level counter and recreates a setup-local counter for each instance', () => {
  let moduleCounter = 0
  const bad: PluginDefinition = {
    id: 'bad',
    setup(api) {
      api.command('count', {
        run(ctx) {
          ctx.update('vars', (vars) => {
            vars.n = ++moduleCounter
          })
          return ctx.done()
        },
      })
    },
  }
  const badGame = runHeadless({ script: '#start\n@bad.count\n@end\n', plugins: [bad] })
  expect(checkReplay(badGame)).toMatchObject({
    ok: false,
    divergence: { entry: -1, reason: 'hash' },
  })
  const good: PluginDefinition = {
    id: 'good',
    setup(api) {
      let counter = 0
      api.command('count', {
        run(ctx) {
          ctx.update('vars', (vars) => {
            vars.n = ++counter
          })
          return ctx.done()
        },
      })
    },
  }
  expect(
    checkReplay(runHeadless({ script: '#start\n@good.count\n@end\n', plugins: [good] })).ok,
  ).toBe(true)
})
it('includes the result and location in advanceUntil errors for halted, stuck and limit outcomes', () => {
  const halt: PluginDefinition = {
    id: 'halt',
    setup(api) {
      api.command('fail', {
        run() {
          throw new Error('bad')
        },
      })
    },
  }
  expect(() =>
    runHeadless({ script: '#start\n@halt.fail\n@end\n', plugins: [halt] }).advanceUntil(),
  ).toThrow(/halted at start\//)
  const stuck: PluginDefinition = {
    id: 'stuck',
    setup(api) {
      api.command('park', { run: (ctx) => ctx.park(null) })
    },
  }
  expect(() =>
    runHeadless({ script: '#start\n@stuck.park\n@end\n', plugins: [stuck] }).advanceUntil(),
  ).toThrow(/stuck at start\//)
  const timer: PluginDefinition = {
    id: 'timer',
    setup(api) {
      api.command('park', {
        run: (ctx) => ctx.park(null, { wakeAfter: 86400001 }),
        wake: (ctx) => ctx.park(null, { wakeAfter: 86400001 }),
      })
    },
  }
  expect(() =>
    runHeadless({ script: '#start\n@timer.park\n@end\n', plugins: [timer] }).advanceUntil(),
  ).toThrow(/limit at start\//)
})

it('uses emit answer lists for drive, recording replay and save round trips', () => {
  const setup = {
    script: '#start\n@p.event\n  @on click\n    @resolve\n@end good\n',
    plugins: [plugin],
  }
  const answers = [{ emit: { name: 'click', args: [] } }]
  const game = runHeadless(setup)
  expect(game.drive(answers)).toMatchObject({ outcome: 'ended', ending: 'good' })
  expect(game.transcript).toMatchObject([
    { answer: answers[0], input: { kind: 'event', name: 'click' } },
  ])
  expect(checkReplay(game).ok).toBe(true)
  expect(checkSaveRoundTrip(setup, answers)).toEqual({ ok: true, points: 1, failures: [] })
})
