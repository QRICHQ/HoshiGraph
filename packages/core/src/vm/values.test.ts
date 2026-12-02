import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import type { JsonObject } from './state'
import { end, lit, loadVm, node, options, program } from './test-support'
import { Vm } from './vm'

it('converts every IR argument shape and retains inline commands only as data', () => {
  const seen: unknown[] = []
  const commands: Record<string, CommandDefinition> = {
    'p.cmd': {
      args: { text: { type: 'text' } },
      run(c) {
        seen.push(c.args)
        return c.done()
      },
    },
  }
  const vm = Vm.start(
    options(
      program([
        node('p', 'p.cmd', {
          plain: lit(1),
          character: { ref: 'character', name: 'hina' },
          attrs: { ref: 'character', name: 'hina', attrs: ['smile'] },
          label: { ref: 'label', name: 'start' },
          asset: { ref: 'asset', name: 'bg' },
          play: { ref: 'play', name: 'game' },
          screen: { ref: 'screen', name: 'hud' },
          list: { list: [lit(1), { call: 'fade', args: [lit(2)] }] },
          text: {
            text: [
              { text: 'hello' },
              { expr: { lit: 1 } },
              { tag: 'w', arg: { expr: { lit: 2 } } },
              { close: 'b' },
              { motion: 'nod', args: [{ expr: { lit: 3 } }] },
              {
                command: {
                  op: 'missing.inline',
                  args: { value: { expr: { lit: 4 } } },
                  wait: true,
                },
              },
            ],
          },
        }),
        end,
      ]),
      commands,
    ),
  )
  expect(vm.status).toBe('ended')
  expect(seen).toEqual([
    {
      plain: 1,
      character: { name: 'hina', attrs: [] },
      attrs: { name: 'hina', attrs: ['smile'] },
      label: 'start',
      asset: 'bg',
      play: 'game',
      screen: 'hud',
      list: [1, { call: 'fade', args: [2] }],
      text: [
        { text: 'hello' },
        { text: '1' },
        { tag: 'w', arg: 2 },
        { close: 'b' },
        { motion: 'nod', args: [3] },
        { command: { op: 'missing.inline', args: { value: 4 }, wait: true } },
      ],
    },
  ])
})
it('evaluates expression arguments for a text schema as read-only without storing them', () => {
  let seen: unknown
  const cmd: CommandDefinition = {
    args: { title: { type: 'text' } },
    run(c) {
      seen = c.args.title
      return c.park(null)
    },
  }
  const vm = Vm.start(
    options(program([node('p', 'p.cmd', { title: { expr: { lit: 'live' } } }), end]), {
      'p.cmd': cmd,
    }),
  )
  expect(seen).toBe('live')
  expect(vm.state.fibers[0]?.frames[0]?.path[0]?.args).toEqual({})
  const bad = Vm.start(
    options(program([node('p', 'p.cmd', { title: { expr: { call: 'random', args: [] } } }), end]), {
      'p.cmd': cmd,
    }),
  )
  expect(bad.diagnostic?.code).toBe('HS6010')
})
it('reports an internal error for a wildcard in an argument', () => {
  const vm = Vm.start(
    options(program([node('p', 'p.cmd', { invalid: { wildcard: true } }), end]), { 'p.cmd': {} }),
  )
  expect(vm.diagnostic?.code).toBe('HS6020')
})

it('reads the saved seed in reactive arguments and prompt text after load', () => {
  const expr = { call: 'seed', args: [] }
  const opts = options(
    program([
      node('line', 'p.line', {
        live: { expr, reactive: true },
        text: { text: [{ expr }] },
      }),
      end,
    ]),
    {
      'p.line': {
        foreground: true,
        args: { live: { type: 'number', reactive: true }, text: { type: 'text' } },
        run: (ctx) => ctx.park(null),
        prompt: (ctx) => ({ kind: 'line', show: ctx.args as JsonObject }),
      },
    },
  )
  const vm = Vm.start(opts)
  const restored = loadVm({ ...opts, seed: 100 }, vm.save())
  for (const game of [vm, restored]) {
    expect(game.prompt()?.prompt?.show).toEqual({ live: 42, text: [{ text: '42' }] })
    expect(game.state.rng).toEqual({ seed: 42, counter: 0 })
  }
})
