import { checkReplay, checkSaveRoundTrip, runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import vn from './index'

it('hides conditional items and ignores hidden or stale item ids', () => {
  const game = runHeadless({
    script:
      '@state\n  selected=0\n# start\n@choice\n  - Hidden [if false]\n    $ selected=1\n  - Visible\n    $ selected=2\n@end',
    plugins: [vn],
  })
  const site = game.advanceUntil('choice')
  expect(site.prompt?.show).toEqual({ options: [{ text: 'Visible', chosen: false }] })
  expect(site.prompt?.options).toHaveLength(1)
  const node = game.vm.save().state.fibers[0]?.frames[0]?.path[0]?.node
  expect(node).toBe(site.node.id)
  game.input({ kind: 'choice', item: 'stale-id' })
  game.input({ kind: 'choice', index: 0 })
  expect(game.state.vars.selected).toBe(0)
  expect(game.prompt()?.instance).toBe(site.instance)
  game.choose(0)
  expect(game.state.vars.selected).toBe(2)
  expect(game.status).toBe('ended')
  expect(checkReplay(game).ok).toBe(true)
})

it('re-evaluates visibility before accepting the previously visible id', () => {
  const game = runHeadless({
    script:
      '# start\n@choice\n  - Conditional [if visible()]\n    @end conditional\n  - Fallback\n    @end fallback',
    settings: { visible: true },
    plugins: [
      vn,
      {
        id: 'p',
        setup(api) {
          api.fn('visible', { minArgs: 0, call: (ctx) => ctx.settings.visible })
        },
      },
    ],
  })
  const old = game.prompt()?.prompt?.options?.[0]?.input
  if (!old) throw new Error('missing item')
  game.input({ kind: 'setting', name: 'visible', value: false })
  game.input(old)
  expect(game.status).toBe('running')
  expect(game.prompt()?.prompt?.options).toHaveLength(1)
  game.choose(0)
  expect(game.ending).toBe('fallback')
})

it('[once] items disappear and ordinary items retain their chosen marker', () => {
  const game = runHeadless({
    script:
      '# start\n@choice\n  - Once [once]\n    -> start\n  - Again\n    -> start\n  - Finish\n    @end',
    plugins: [vn],
  })
  const once = game.prompt()?.prompt?.options?.[0]?.input
  if (!once) throw new Error('missing once item')
  game.choose(0)
  expect(game.prompt()?.prompt?.options?.map((option) => option.label)).toEqual(['Again', 'Finish'])
  game.input(once)
  expect(game.prompt()?.prompt?.options).toHaveLength(2)
  game.choose(0)
  expect(game.prompt()?.prompt?.show).toEqual({
    options: [
      { text: 'Again', chosen: true },
      { text: 'Finish', chosen: false },
    ],
  })
  game.choose(1)
  expect(game.status).toBe('ended')
})

it.each(['', '\n  @on timeout [if false]\n    @end wrong'])(
  'timeout with no available handler completes: %s',
  (handler) => {
    const game = runHeadless({
      script: `# start\n@choice timeout=0.1s\n  - Pick\n    @end picked${handler}\n@end timeout`,
      plugins: [vn],
    })
    game.wait(40)
    game.input({ kind: 'choice', item: 'invalid' })
    expect(game.vm.nextTick()).toBe(100)
    game.wait('next')
    expect(game.ending).toBe('timeout')
    expect(game.state.clock.tick).toBe(100)
  },
)

it('timeout waits for its handler dialogue to finish before continuing', () => {
  const setup = {
    script:
      '@state\n  finished=false\n# start\n@choice timeout=0.1s\n  - Pick\n    @end picked\n  @on timeout\n    Too late\n    $ finished=true\nAfter\n@end timeout',
    plugins: [vn],
  }
  const game = runHeadless(setup)
  game.wait('next')
  expect(game.last('say')?.show).toMatchObject({ text: 'Too late' })
  expect(game.state.vars.finished).toBe(false)
  game.answer({ input: { kind: 'action', name: 'advance' } })
  expect(game.state.vars.finished).toBe(true)
  expect(game.last('say')?.show).toMatchObject({ text: 'After' })
  expect(game.drive([]).outcome).toBe('ended')
  expect(checkReplay(game).ok).toBe(true)
  expect(checkSaveRoundTrip(setup, [{ wait: 'next' }])).toMatchObject({ ok: true, points: 3 })
})

it('selection cancels timeout while executing the selected item', () => {
  const game = runHeadless({
    script:
      '# start\n@choice timeout=0.1s\n  - Pick\n    Selected\n  @on timeout\n    @end wrong\n@end picked',
    plugins: [vn],
  })
  game.choose(0)
  expect(game.vm.nextTick()).toBe(null)
  game.wait(200)
  expect(game.last('say')?.show).toMatchObject({ text: 'Selected' })
  expect(game.drive([]).ending).toBe('picked')
})

it.each([false, true])('all-hidden choice: finishes or waits for its timeout (%s)', (timed) => {
  const game = runHeadless({
    script: `# start\n@choice${timed ? ' timeout=0.1s' : ''}\n  - Hidden [if false]\n    @end wrong\n@end empty`,
    plugins: [vn],
  })
  if (timed) {
    expect(game.prompt()?.prompt).toEqual({ kind: 'choice', show: { options: [] }, options: [] })
    game.wait('next')
  }
  expect(game.ending).toBe('empty')
  expect(checkReplay(game).ok).toBe(true)
})
