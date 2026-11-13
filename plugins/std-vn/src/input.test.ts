import type { CommandContext, JsonValue } from '@hoshigraph/plugin-sdk'
import { runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import vn from './index'

it.each([
  ['default="Guest"', '', 'Guest'],
  ['', '', ''],
  ['default="Guest"', 'Player', 'Player'],
])('input accepts empty/default/value: %s %s', (fallback, value, expected) => {
  const game = runHeadless({
    script: `@state\n  player="old"\n# start\n@input player prompt="Name?" ${fallback}\n@end`,
    plugins: [vn],
  })
  expect(game.prompt()?.prompt).toMatchObject({
    kind: 'input',
    show: { prompt: 'Name?', default: fallback ? 'Guest' : '' },
    default: { kind: 'text', value: fallback ? 'Guest' : '' },
  })
  game.input({ kind: 'action', name: 'advance' })
  game.input({ kind: 'text', value: 42 })
  expect(game.state.vars.player).toBe('old')
  game.input({ kind: 'text', value })
  expect(game.state.vars.player).toBe(expected)
  expect(game.status).toBe('ended')
})

it('input defaults and interpolated prompt text are re-evaluated', () => {
  const game = runHeadless({
    script:
      '@state\n  player=""\n# start\n@input player prompt="{$name()}?" default="{$name()}"\n@end',
    settings: { name: 'First' },
    plugins: [
      vn,
      {
        id: 'p',
        setup(api) {
          api.fn('name', { minArgs: 0, call: (ctx) => ctx.settings.name })
        },
      },
    ],
  })
  game.input({ kind: 'setting', name: 'name', value: 'Second' })
  expect(game.prompt()?.prompt?.show).toEqual({ prompt: 'Second?', default: 'Second' })
  game.input({ kind: 'text', value: '' })
  expect(game.state.vars.player).toBe('Second')
})

it.each(['missing', 'toString'])('input rejects undeclared or inherited variable %s', (name) => {
  const game = runHeadless({ script: `# start\n@input ${name}\n@end`, plugins: [vn] })
  expect(game.status).toBe('halted')
  expect(game.vm.diagnostic).toMatchObject({ code: 'HS6021', params: { callback: 'run' } })
  expect(game.vm.diagnostic?.message).toContain('not declared in @state')
})

it('title waits by default, respects nowait and @wait, nvl has no slice', () => {
  const game = runHeadless({
    script:
      '# start\n@title "Title"\n@nvl\n  Hello\n@title "Overlay" duration=0.5s nowait\nStill here\n@wait\nDone\n@end',
    plugins: [vn],
  })
  expect(game.vm.nextTick()).toBe(2000)
  game.vm.advance(2000)
  expect(game.last('say')?.show).toMatchObject({ text: 'Hello' })
  game.input({ kind: 'action', name: 'advance' })
  expect(game.state.clock.tick).toBe(2000)
  expect(game.last('say')?.show).toMatchObject({ text: 'Still here' })
  game.input({ kind: 'action', name: 'advance' })
  expect(game.vm.nextTick()).toBe(2500)
  game.vm.advance(500)
  expect(game.last('say')?.show).toMatchObject({ text: 'Done' })
  expect(game.state.slices).toEqual({})
})

it('input rechecks the variable before writing an answer', () => {
  const game = runHeadless({
    script: '@state\n  player=""\n# start\n@input player\n@end',
    plugins: [
      {
        ...vn,
        setup(api) {
          vn.setup({
            ...api,
            command(name, command) {
              api.command(
                name,
                name === 'input'
                  ? {
                      ...command,
                      run(ctx) {
                        const result = command.run?.(ctx)
                        ctx.update('vars', (vars) => {
                          delete vars.player
                        })
                        return result
                      },
                    }
                  : command,
              )
            },
          })
        },
      },
    ],
  })
  game.input({ kind: 'text', value: 'Must not recreate the variable' })
  expect(game.status).toBe('halted')
  expect(game.vm.diagnostic?.message).toContain('not declared in @state')
  expect(game.state.vars).not.toHaveProperty('player')
})

it('title emits the fully qualified operation and plain text', () => {
  const effects: { spec: JsonValue; duration: number }[] = []
  const game = runHeadless({
    script: '# start\n@title "{b}Opening{/b}" duration=0.1s\n@end',
    plugins: [
      {
        ...vn,
        setup(api) {
          vn.setup({
            ...api,
            command(name, command) {
              api.command(name, {
                ...command,
                run(ctx) {
                  const observed: CommandContext = Object.assign(Object.create(ctx), {
                    effect(spec: JsonValue, options: { duration: number }) {
                      effects.push({ spec, ...options })
                      ctx.effect(spec, options)
                    },
                  })
                  return command.run?.(observed)
                },
              })
            },
          })
        },
      },
    ],
  })
  expect(effects).toEqual([{ spec: { op: 'vn.title', text: 'Opening' }, duration: 100 }])
  expect(game.vm.nextTick()).toBe(100)
})
