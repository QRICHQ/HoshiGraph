import { checkReplay, checkSaveRoundTrip, runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import vn from './index'
import { textSpeed } from './text'

const advance = { kind: 'action', name: 'advance' }
const characters = {
  hina: { name: '日菜', groups: { face: ['smile', 'shy'] }, motions: ['nod'] },
  rin: { groups: {} },
}

it.each([undefined, 0, 40])('instant text versus click to complete: %s', (textSpeed) => {
  const game = runHeadless({
    script: '# start\n下次，{w=0.3}下次也一起回家吧。\n@end',
    plugins: [vn],
    settings: textSpeed === undefined ? {} : { textSpeed },
  })
  expect(game.vm.nextTick()).toBe(null)
  const instance = game.prompt()?.instance
  game.input({ kind: 'action', name: 'unrelated' })
  expect(game.prompt()?.instance).toBe(instance)
  game.input(advance)
  if (textSpeed) {
    expect(game.status).toBe('running')
    expect(game.prompt()?.instance).toBe(instance)
    game.input(advance)
  }
  expect(game.status).toBe('ended')
  expect(checkReplay(game).ok).toBe(true)
})

it('C3: changing real textSpeed changes the result, is recorded, and replays identically', () => {
  const setup = { script: '# start\nHello\n@end', plugins: [vn] }
  const fast = runHeadless({ ...setup, settings: { textSpeed: 0 } })
  const slow = runHeadless({ ...setup, settings: { textSpeed: 40 } })
  fast.input(advance)
  slow.input(advance)
  expect(fast.status).toBe('ended')
  expect(slow.status).toBe('running')
  const changed = runHeadless({ ...setup, settings: { textSpeed: 40 } })
  changed.input({ kind: 'setting', name: 'textSpeed', value: 0 })
  changed.input(advance)
  expect(changed.status).toBe('ended')
  expect(changed.recording().entries).toContainEqual(
    expect.objectContaining({
      op: 'input',
      input: { kind: 'setting', name: 'textSpeed', value: 0 },
    }),
  )
  const first = checkReplay(changed),
    second = checkReplay(changed)
  expect(first.ok).toBe(true)
  expect(second.ok).toBe(true)
  expect(first.vm?.state).toEqual(changed.state)
  expect(first.vm?.state).toEqual(second.vm?.state)
})

it('click segments keep cumulative plain text and one rollback interaction point', () => {
  const game = runHeadless({
    script: '# start\nBefore\nA{w=0.5}{w}B{br}{ruby=reading}字{/ruby}{w}C{w=0.3}\n@end',
    plugins: [vn],
  })
  game.input(advance)
  const instance = game.prompt()?.instance
  expect(game.last('say')?.show).toMatchObject({ text: 'A' })
  game.input(advance)
  expect(game.prompt()?.instance).toBe(instance)
  expect(game.last('say')?.show).toMatchObject({ text: 'AB\n字' })
  game.input(advance)
  expect(game.last('say')?.show).toMatchObject({ text: 'AB\n字C' })
  expect(game.vm.rollback()).toBe(true)
  expect(game.last('say')?.show).toMatchObject({ text: 'A' })
  expect(game.vm.rollback()).toBe(true)
  expect(game.last('say')?.show).toMatchObject({ text: 'Before' })
})

it.each([849, 850])(
  'code points, interpolation, pause, speed and ruby duration at %s ms',
  (elapsed) => {
    // 2 code points * 100 + 500 ms pause + (B + the ruby base character + Z) * 50 = 850 ms.
    const game = runHeadless({
      script:
        '@state\n  extra="Z"\n# start\nA😀{w=0.5}{speed=2}B{ruby="long-reading"}字{/ruby}{$extra}{b}{/b}{br}\n@end',
      plugins: [vn],
      settings: { textSpeed: 100 },
    })
    expect(game.last('say')?.show).toMatchObject({ text: 'A😀B字Z\n' })
    game.wait(elapsed)
    game.input(advance)
    expect(game.status).toBe(elapsed < 850 ? 'running' : 'ended')
    if (elapsed < 850) game.input(advance)
    expect(game.status).toBe('ended')
  },
)

it('segment start time resets and speed carries across click boundaries', () => {
  const game = runHeadless({
    script: '# start\n{speed=2}A{w}BC\n@end',
    plugins: [vn],
    settings: { textSpeed: 100 },
  })
  game.wait(50)
  game.input(advance)
  game.wait(99)
  game.input(advance)
  expect(game.status).toBe('running')
  game.input(advance)
  expect(game.status).toBe('ended')
})

it('speaker overrides, display names, id fallback, quoted speakers and narration', () => {
  const game = runHeadless({
    script: '# start\nhina as "???": One\nhina: Two\nrin: Three\n"Passerby": Four\nNarration\n@end',
    plugins: [vn],
    characters,
  })
  for (const [speaker, character] of [
    ['???', 'hina'],
    ['日菜', 'hina'],
    ['rin', 'rin'],
    ['Passerby', null],
    [null, null],
  ]) {
    expect(game.last('say')?.show).toMatchObject({ speaker, character })
    game.input(advance)
  }
  expect(game.status).toBe('ended')
})

it('speaker block lines work without stage; speaker and inline motions are ignored', () => {
  const game = runHeadless({
    script: '# start\nhina:\n  First\n  .shy ~nod Second{~nod}\n  @input is just text\n@end',
    plugins: [vn],
    characters,
  })
  for (const text of ['First', 'Second', '@input is just text']) {
    expect(game.last('say')?.show).toEqual({ speaker: '日菜', character: 'hina', text })
    game.input(advance)
  }
  expect(game.state.slices).toEqual({})
  expect(game.status).toBe('ended')
})

it('text and duration re-evaluate on every callback', () => {
  const game = runHeadless({
    script: '# start\n{$speedText()}\n@end',
    settings: { textSpeed: 100, long: true },
    plugins: [
      vn,
      {
        id: 'probe',
        setup(api) {
          api.fn('speedText', { minArgs: 0, call: (ctx) => (ctx.settings.long ? 'long' : 'x') })
        },
      },
    ],
  })
  game.wait(100)
  game.input({ kind: 'setting', name: 'long', value: false })
  expect(game.last('say')?.show).toMatchObject({ text: 'x' })
  game.input(advance)
  expect(game.status).toBe('ended')
})

it('save round trips preserve partially completed segments and representative vn flow', () => {
  const setup = {
    script:
      '@state\n  player=""\n# start\n@title "Opening" duration=0.1s\n@nvl\n  hina.smile: A{w}B\n@input player prompt="Name?" default="Guest"\n@choice\n  - Continue\n    {$player}\n@end good',
    plugins: [vn],
    characters,
    settings: { textSpeed: 30 },
  }
  const game = runHeadless(setup)
  game.advanceUntil('choice')
  expect(game.state.vars.player).toBe('Guest')
  game.choose(0)
  expect(game.drive([]).outcome).toBe('ended')
  expect(game.ending).toBe('good')
  expect(checkReplay(game).ok).toBe(true)
  const roundTrip = checkSaveRoundTrip(setup, [{ option: 0 }])
  expect(roundTrip.ok).toBe(true)
  expect(roundTrip.points).toBeGreaterThan(5)
})

it.each([undefined, null, 0, -1, '40', 'x', true, [], {}].map((value) => ({ value })))(
  'invalid textSpeed $value ignores pauses in run and wake',
  ({ value }) => {
    for (const changeWhileParked of [false, true]) {
      const game = runHeadless({
        script: '# start\nHi{w=0.5}\n@end',
        plugins: [vn],
        settings: changeWhileParked
          ? { textSpeed: 40 }
          : value === undefined
            ? {}
            : { textSpeed: value },
      })
      if (changeWhileParked)
        game.input({ kind: 'setting', name: 'textSpeed', value: value ?? null })
      game.input(advance)
      expect(game.status).toBe('ended')
      expect(game.state.clock.tick).toBe(0)
    }
  },
)

it('textSpeed accepts only finite positive numbers', () => {
  // Nonfinite values cannot enter VM settings, so check this boundary directly.
  for (const value of [NaN, Infinity, -Infinity]) expect(textSpeed(value)).toBe(0)
  expect(textSpeed(0.5)).toBe(0.5)
  expect(textSpeed(40)).toBe(40)
})

it.each([16, 17])('ready matches the fractional schedule boundary at tick %s', (tick) => {
  const game = runHeadless({
    script: '# start\n{speed=3}A\n@end',
    plugins: [vn],
    settings: { textSpeed: 50 },
  })
  expect(game.prompt()?.prompt?.ready).toBe(17)
  game.wait(tick)
  game.input(advance)
  expect(game.status).toBe(tick < 17 ? 'running' : 'ended')
  if (tick < 17) expect(game.prompt()?.prompt?.ready).toBeLessThanOrEqual(tick)
})
it('ready follows current settings, zero-duration segments and segment start ticks', () => {
  const game = runHeadless({
    script: '# start\nA{w}B{w}\n@end',
    plugins: [vn],
    settings: { textSpeed: 30 },
  })
  expect(game.prompt()?.prompt?.ready).toBe(30)
  game.input({ kind: 'setting', name: 'textSpeed', value: 50 })
  expect(game.prompt()?.prompt?.ready).toBe(50)
  game.wait(50)
  game.input(advance)
  expect(game.prompt()?.prompt?.ready).toBe(100)
  game.wait(50)
  game.input(advance)
  expect(game.prompt()?.prompt?.ready).toBe(100)
})
it('backlog captures final segmented text and the selected choice input', () => {
  const game = runHeadless({
    script: '# start\nOne\nA{w}B{w}C\n@choice\n  - Yes\n    After\n@end',
    plugins: [vn],
  })
  game.input(advance)
  game.input(advance)
  expect(game.vm.backlog().at(-1)?.prompt?.show).toMatchObject({ text: 'AB' })
  game.input(advance)
  game.input(advance)
  const choice = game.prompt()?.prompt?.options?.[0]?.input
  if (!choice) throw new Error('Missing choice')
  game.input(choice)
  const entries = game.vm.backlog()
  expect(entries).toHaveLength(4)
  expect(entries[1]?.prompt?.show).toMatchObject({ text: 'ABC' })
  expect(entries[2]?.prompt?.kind).toBe('choice')
  expect(entries[2]?.exit).toEqual({ kind: 'input', input: choice })
  expect(entries[3]?.exit).toBeNull()
  expect(game.vm.rollback(2)).toBe(true)
  expect(game.vm.backlog()).toHaveLength(2)
  expect(checkReplay(game).ok).toBe(true)
})
