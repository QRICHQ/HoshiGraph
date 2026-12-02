import { type CommandContext, definePlugin, type JsonValue } from '@hoshigraph/plugin-sdk'
import {
  checkReplay,
  checkSaveRoundTrip,
  type HeadlessSetup,
  runHeadless,
} from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import vn from '../../std-vn/src/index'
import stage from './index'

const characters = {
  hina: { name: '日菜', groups: { face: ['smile', 'shy'], outfit: ['uniform', 'casual'] } },
  rin: { groups: {} },
}
const plugins = [
  { definition: stage, provides: ['stage'] },
  { definition: vn, optionalDependsOn: ['stage'] },
]
const advance = { kind: 'action', name: 'advance' }

it('appearance merges by group, survives hide/scene, and show updates in place', () => {
  const game = runHeadless({
    script:
      '# start\n@show hina.smile.uniform at left\n@show rin at right layer=fg\nhina.shy ~nod: Hello\n@show hina at center layer=bg\nUpdated\n@hide hina\nHidden\n@scene classroom\nEmpty\n@show hina at right\nBack\n@end',
    plugins,
    characters,
  })
  expect(game.state.slices.stage).toMatchObject({
    shown: [
      { character: 'hina', position: 'left', layer: 'main' },
      { character: 'rin', position: 'right', layer: 'fg' },
    ],
    appearance: { hina: { face: 'shy', outfit: 'uniform' } },
  })
  game.input(advance)
  expect(game.state.slices.stage).toMatchObject({
    shown: [
      { character: 'hina', position: 'center', layer: 'bg' },
      { character: 'rin', position: 'right', layer: 'fg' },
    ],
  })
  game.input(advance)
  expect(game.state.slices.stage).toMatchObject({
    shown: [{ character: 'rin', position: 'right', layer: 'fg' }],
    appearance: { hina: { face: 'shy', outfit: 'uniform' } },
  })
  game.input(advance)
  expect(game.state.slices.stage).toMatchObject({
    background: 'classroom',
    shown: [],
    appearance: { hina: { face: 'shy', outfit: 'uniform' } },
  })
  game.input(advance)
  expect(game.state.slices.stage).toMatchObject({
    shown: [{ character: 'hina', position: 'right', layer: 'main' }],
    appearance: { hina: { face: 'shy', outfit: 'uniform' } },
  })
})

it('motion/transition effects carry operation, target, parameters; inline actions do not execute', () => {
  const effects: { spec: JsonValue; duration: number }[] = []
  function capture<C extends Pick<CommandContext, 'effect'>>(ctx: C): C {
    return Object.assign(Object.create(ctx), {
      effect(spec: JsonValue, options: { duration: number }) {
        effects.push({ spec, ...options })
        ctx.effect(spec, options)
      },
    })
  }
  const observed = definePlugin({
    ...stage,
    setup(api) {
      stage.setup({
        ...api,
        command(name, command) {
          api.command(name, {
            ...command,
            run(ctx) {
              return command.run?.(capture(ctx))
            },
          })
        },
        provide(name, service) {
          const methods = Object.fromEntries(
            Object.entries(service).map(([key, method]) => [
              key,
              (ctx: CommandContext, ...args: unknown[]) => method(capture(ctx), ...args),
            ]),
          )
          api.provide(name, methods)
        },
      })
    },
  })
  const game = runHeadless({
    script:
      '# start\n@show hina with fade(0.2s)\nhina ~jump(2) ~wave: Hi{~nod}{@flash red 0.1s}\n@end',
    plugins: [
      { definition: observed, provides: ['stage'] },
      { definition: vn, optionalDependsOn: ['stage'] },
    ],
    characters,
  })
  game.vm.advance(200)
  expect(effects).toEqual([
    {
      spec: { op: 'stage.show', target: 'hina', transition: { call: 'fade', args: [200] } },
      duration: 200,
    },
    { spec: { op: 'stage.motion', target: 'hina', motion: 'jump', args: [2] }, duration: 0 },
    { spec: { op: 'stage.motion', target: 'hina', motion: 'wave', args: [] }, duration: 0 },
  ])
  expect(game.vm.nextTick()).toBe(null)
  expect(game.last('say')?.show).toMatchObject({ text: 'Hi' })
  game.input(advance)
  expect(game.status).toBe('ended')
  expect(game.state.clock.tick).toBe(200)
})

it('the stateless service diagnoses unknown attrs and safely handles special identifier keys', () => {
  const messages: string[] = []
  const probe = definePlugin({
    id: 'probe',
    setup(api) {
      const service = api.use<{ setAppearance: typeof import('./state').setAppearance }>('stage')
      api.command('apply', {
        run(ctx) {
          service.setAppearance(
            {
              ...ctx,
              diagnostic(message) {
                messages.push(message)
                ctx.diagnostic(message)
              },
            },
            '__proto__',
            ['smile', 'unknown'],
          )
          return ctx.done()
        },
      })
    },
  })
  const setup = {
    script: '# start\n@apply\n@end',
    plugins: [
      { definition: stage, provides: ['stage'] },
      { definition: probe, dependsOn: ['stage'] },
    ],
    characters: { ['__proto__']: { groups: { ['__proto__']: ['smile'] } } },
  }
  const first = runHeadless(setup),
    second = runHeadless(setup)
  expect(messages).toEqual([
    "Unknown attribute 'unknown' for character '__proto__'",
    "Unknown attribute 'unknown' for character '__proto__'",
  ])
  expect(first.state.slices.stage).toMatchObject({
    appearance: { ['__proto__']: { ['__proto__']: 'smile' } },
  })
  expect(second.state).toEqual(first.state)
})

it('move, camera and reset update the slice and default to waiting', () => {
  const game = runHeadless({
    script:
      '# start\n@show hina\n@move hina to right 0.8s\nMoved\n@camera zoom 1.3 on hina 0.6s\nZoomed\n@camera reset\nReset\n@end',
    plugins,
    characters,
  })
  expect(game.vm.nextTick()).toBe(800)
  expect(game.state.slices.stage).toMatchObject({
    shown: [{ character: 'hina', position: 'right', layer: 'main' }],
  })
  game.vm.advance(800)
  game.input(advance)
  expect(game.vm.nextTick()).toBe(1400)
  expect(game.state.slices.stage).toMatchObject({ camera: { zoom: 1.3, target: 'hina' } })
  game.vm.advance(600)
  game.input(advance)
  expect(game.state.slices.stage).toMatchObject({ camera: { zoom: 1, target: null } })
  expect(game.last('say')?.show).toMatchObject({ text: 'Reset' })
})

it.each(['fade', 'dissolve', 'slide_in', 'wipe', 'pixelate'])(
  'registers %s and honors default wait, nowait and explicit wait',
  (transition) => {
    const game = runHeadless({
      script: `# start\n@scene room with ${transition}(0.1s)\n@show hina with ${transition}(0.2s) nowait\nVisible\n@hide hina with ${transition}(0.3s)\nHidden\n@end`,
      plugins,
      characters,
    })
    expect(game.vm.nextTick()).toBe(100)
    game.vm.advance(100)
    expect(game.last('say')?.show).toMatchObject({ text: 'Visible' })
    game.input(advance)
    expect(game.vm.nextTick()).toBe(400)
    game.vm.advance(300)
    expect(game.last('say')?.show).toMatchObject({ text: 'Hidden' })
  },
)

it('transient effects do not enter the slice; tint and weather persist without default waits', () => {
  const game = runHeadless({
    script:
      '# start\n@shake screen strong\n@flash white 0.2s\n@tint sepia 0.3s\n@weather rain fade_in=0.4s\nNow\n@wait\nLater\n@tint clear\n@weather clear\nClear\n@end',
    plugins,
  })
  expect(game.state.clock.tick).toBe(0)
  expect(game.state.slices.stage).toEqual({
    background: null,
    shown: [],
    appearance: {},
    camera: { zoom: 1, target: null },
    tint: 'sepia',
    weather: 'rain',
  })
  game.input(advance)
  expect(game.vm.nextTick()).toBe(400)
  game.vm.advance(400)
  game.input(advance)
  expect(game.state.slices.stage).toMatchObject({ tint: null, weather: null })
  expect(game.last('say')?.show).toMatchObject({ text: 'Clear' })
})

it('representative stage script has identical replay and saves at each prompt', () => {
  const setup: HeadlessSetup = {
    script:
      '# start\n@scene room with dissolve(0.1s)\n@show hina.smile.uniform at left with slide_in(0.2s)\nhina.shy ~nod: Hi\n@move hina to right 0.3s\n@camera zoom 1.3 on hina 0.1s\n@tint sepia\n@weather rain fade_in=0.1s\nThere\n@hide hina with wipe(0.1s)\n@scene outside with pixelate(0.1s)\nGone\n@end',
    plugins,
    characters,
  }
  const game = runHeadless(setup)
  expect(game.drive([]).outcome).toBe('ended')
  expect(checkReplay(game).ok).toBe(true)
  expect(checkSaveRoundTrip(setup, [])).toEqual({ ok: true, points: 3, failures: [] })
})

it('long-form say applies attributes carried by the character reference', () => {
  const game = runHeadless({
    script: '# start\n@say "Hello" speaker=hina.smile.uniform\n@end',
    plugins,
    characters,
  })
  expect(game.state.slices.stage).toMatchObject({
    appearance: { hina: { face: 'smile', outfit: 'uniform' } },
    shown: [],
  })
})

it('moving a character that is not shown reports a diagnostic without a movement effect', () => {
  const messages: string[] = []
  const effects: JsonValue[] = []
  const observed = definePlugin({
    ...stage,
    setup(api) {
      stage.setup({
        ...api,
        command(name, command) {
          api.command(name, {
            ...command,
            run(ctx) {
              const observed: typeof ctx = Object.assign(Object.create(ctx), {
                diagnostic(message: string) {
                  messages.push(message)
                  ctx.diagnostic(message)
                },
                effect(spec: JsonValue, options: { duration: number }) {
                  effects.push(spec)
                  ctx.effect(spec, options)
                },
              })
              return command.run?.(observed)
            },
          })
        },
      })
    },
  })
  const game = runHeadless({
    script: '# start\n@move hina to right 0.8s\n@end',
    plugins: [{ definition: observed, provides: ['stage'] }],
    characters,
  })
  expect(messages).toEqual(["Cannot move character 'hina' because it is not shown"])
  expect(effects).toEqual([])
  expect(game.state.slices.stage).toMatchObject({ shown: [] })
  expect(game.state.clock.tick).toBe(0)
  expect(game.status).toBe('ended')
})
