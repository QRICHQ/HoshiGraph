import { runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import vn from '../../std-vn/src/index'
import stage from './index'

const plugins = [
  { definition: stage, provides: ['stage'] },
  { definition: vn, optionalDependsOn: ['stage'] },
]
const characters = {
  hina: { name: '日菜', groups: { outfit: ['uniform', 'casual'], face: ['normal', 'smile'] } },
}
const definitions = {
  hina: {
    name: '日菜',
    color: '#f29bb8',
    sprite: { type: 'layered', root: 'sprites/hina' },
    motions: { fidget: 'preset:sway(small)' },
  },
}
const advance = { kind: 'action', name: 'advance' }

it('projects background and characters with layered sources and motion aliases', () => {
  const game = runHeadless(
    {
      script: '# start\n@scene classroom\n@show hina.smile at left\nHello\n@end',
      plugins,
      characters,
      definitions,
    },
    { render: true },
  )
  const { nodes } = game.frame().stage
  expect(nodes).toEqual([
    expect.objectContaining({ key: 'stage/bg', src: 'classroom', fit: 'cover', x: 960 }),
    expect.objectContaining({
      key: 'stage/char:hina',
      // The default outfit is the first attribute of its group.
      src: ['sprites/hina/base', 'sprites/hina/outfit/uniform', 'sprites/hina/face/smile'],
      x: 480,
      y: 1080,
      hint: { label: '日菜 · uniform/smile', color: '#f29bb8' },
      motions: { fidget: { name: 'sway', args: ['small'] } },
    }),
  ])
  game.input(advance)
})

it('maps effects to intents: scene transitions cover the whole stage', () => {
  const game = runHeadless(
    {
      script:
        '# start\n@scene a with fade(1s)\n@show hina with dissolve(0.5s)\n@move hina to right 0.8s\nhina ~jump: Hi\n@shake screen\n@flash white 0.2s\nBye\n@end',
      plugins,
      characters,
      definitions,
    },
    { render: true },
  )
  // Scene, show and move wait for their effects: step through each wait.
  const intents = []
  for (const ticks of [1000, 500, 800, 0]) {
    intents.push(...game.frame().stage.intents.map(({ at: _, ...intent }) => intent))
    if (ticks) game.wait(ticks)
  }
  expect(intents).toEqual([
    { kind: 'transition', key: 'stage/*', transition: { name: 'fade', duration: 1000, args: [] } },
    {
      kind: 'transition',
      key: 'stage/char:hina',
      transition: { name: 'dissolve', duration: 500, args: [] },
    },
    { kind: 'move', key: 'stage/char:hina', duration: 800 },
    { kind: 'motion', key: 'stage/char:hina', name: 'jump', args: [] },
  ])
  game.input(advance)
  expect(game.frame().stage.intents.map(({ at: _, ...intent }) => intent)).toEqual([
    { kind: 'screen', name: 'shake', args: { strong: false }, duration: 0 },
    { kind: 'screen', name: 'flash', args: { color: 'white', duration: 200 }, duration: 200 },
  ])
})

it('single-attribute groups are overlays that stay off until set', () => {
  const game = runHeadless(
    {
      script: '# start\n@show hina\nA\n@show hina.wet\nB\n@end',
      plugins,
      characters: { hina: { groups: { face: ['normal', 'smile'], extra: ['wet'] } } },
      definitions: { hina: { sprite: { type: 'layered', root: 's' } } },
    },
    { render: true },
  )
  expect(game.frame().stage.nodes[0]?.src).toEqual(['s/base', 's/face/normal'])
  game.input(advance)
  expect(game.frame().stage.nodes[0]?.src).toEqual(['s/base', 's/face/normal', 's/extra/wet'])
})

it('projects camera, tint and weather and times their changes', () => {
  const game = runHeadless(
    {
      script:
        '# start\n@show hina at left\n@camera zoom 1.5 on hina 0.4s\n@tint night 1s\n@weather rain fade_in=2s\nHi\n@camera reset\n@tint clear\n@weather clear\nBye\n@end',
      plugins,
      characters,
      definitions,
    },
    { render: true },
  )
  game.wait(400)
  const frame = game.frame().stage
  expect(frame.screen).toEqual({
    camera: { zoom: 1.5, focus: 'stage/char:hina' },
    tint: 'night',
    weather: 'rain',
  })
  expect(frame.intents.map(({ at: _, ...intent }) => intent)).toEqual([
    { kind: 'screen', name: 'camera', args: {}, duration: 400 },
    { kind: 'screen', name: 'tint', args: {}, duration: 1000 },
    { kind: 'screen', name: 'weather', args: {}, duration: 2000 },
  ])
  game.input(advance)
  expect(game.frame().stage.screen).toEqual({ camera: { zoom: 1, focus: null } })
})
