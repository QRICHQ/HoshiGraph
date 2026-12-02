import { definePlugin } from '@hoshigraph/plugin-sdk'
import { runHeadless } from '@hoshigraph/plugin-sdk/testing'
import vn from '@hoshigraph/plugin-std-vn'
import { expect, it } from 'vitest'
import { isOpen, loopingMenu } from './menu'

const desk = definePlugin({
  id: 'desk',
  setup(api) {
    api.ui.slot('dialog.menu', () => null)
    api.command(
      'menu',
      loopingMenu({
        ai: { description: 'Inspect the desk.' },
        args: { card: { type: 'string', default: 'visitor' } },
        mount(ctx) {
          ctx.ui.mount('dialog.menu', (view) => (isOpen(view.parked) ? { open: true } : null))
        },
        show: (ctx) => ({ card: typeof ctx.args.card === 'string' ? ctx.args.card : null }),
      }),
    )
  },
})

const plugins = [vn, desk]
const advance = { kind: 'action', name: 'advance' }

it('numbers only open items, rejects stale inputs and marks repeat selections', () => {
  const game = runHeadless({
    plugins,
    script: `@state
    visits = 0
# start
@menu card="guest"
    - Hidden [if false]
        @end wrong
    - Badge [once]
        $ visits += 1
    - Ask
        $ visits += 1
    - Leave [if visits > 0]
        -> exit
@end wrong
# exit
@end outside`,
  })
  const first = game.prompt()?.prompt
  expect(first?.options?.map((o) => o.label)).toEqual(['Badge', 'Ask'])
  const badge = first?.options?.[0]?.input
  if (!badge) throw new Error('Missing Badge input')
  expect(badge).toEqual({ kind: 'choice', item: expect.any(String) })
  game.input(badge)
  game.input(badge)
  expect(game.state.vars.visits).toBe(1)
  game.choose(0)
  expect(game.state.vars.visits).toBe(2)
  expect(game.prompt()?.prompt).toMatchObject({
    kind: 'choice',
    show: {
      card: 'guest',
      options: [
        { text: 'Ask', chosen: true },
        { text: 'Leave', chosen: false },
      ],
    },
  })
  game.choose(1)
  expect(game.ending).toBe('outside')
})

it('re-evaluates until when the body returns with a repeatable item still open', () => {
  const game = runHeadless({
    plugins,
    script: `@state
    finished = false
# start
@menu until=$(finished)
    - Finish
        $ finished = true
@end complete`,
  })
  game.choose(0)
  expect(game.ending).toBe('complete')
  expect(game.state.vars.finished).toBe(true)
})

it.each([
  ['@menu until=true', 'Visible'],
  ['@menu', 'Hidden [if false]'],
])('continues immediately for %s with %s', (command, label) => {
  const game = runHeadless({
    plugins,
    script: `# start
${command}
    - ${label}
        @end wrong
@end empty`,
  })
  expect(game.ending).toBe('empty')
})

it('restores the menu and its child independently and exhausts the last item', () => {
  const game = runHeadless(
    {
      plugins,
      script: `@state
    count = 0
# start
@menu
    - Check [once]
        Inspecting
        $ count += 1
    - Exit [once]
        $ count += 1
@end complete`,
    },
    { render: true },
  )
  const labels = () => game.prompt()?.prompt?.options?.map((o) => o.label)
  const overlay = () =>
    game.frame().ui.some((slot) => slot.slot === 'dialog.menu' && slot.props !== null)
  game.load(game.vm.save())
  expect(labels()).toEqual(['Check', 'Exit'])
  expect(overlay()).toBe(true)
  game.choose(0)
  game.load(game.vm.save())
  expect(game.prompt()?.prompt?.kind).toBe('say')
  expect(overlay()).toBe(false)
  game.input(advance)
  expect(game.state.vars.count).toBe(1)
  expect(labels()).toEqual(['Exit'])
  expect(overlay()).toBe(true)
  game.load(game.vm.save())
  expect(labels()).toEqual(['Exit'])
  game.choose(0)
  expect(game.ending).toBe('complete')
  expect(game.state.vars.count).toBe(2)
})

it('rolls back a loop iteration and restores its once item', () => {
  const game = runHeadless({
    plugins,
    script: `@state
    count = 0
# start
@menu
    - Check [once]
        $ count += 1
    - Exit
        @end exit
@end`,
  })
  game.choose(0)
  expect(game.state.vars.count).toBe(1)
  expect(game.vm.rollback()).toBe(true)
  expect(game.state.vars.count).toBe(0)
  expect(game.prompt()?.prompt?.options?.map((o) => o.label)).toEqual(['Check', 'Exit'])
  game.choose(1)
  expect(game.ending).toBe('exit')
})
