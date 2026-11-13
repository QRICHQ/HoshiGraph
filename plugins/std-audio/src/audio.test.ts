import { type CommandContext, definePlugin, type JsonValue } from '@hoshigraph/plugin-sdk'
import { checkReplay, checkSaveRoundTrip, runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import vn from '../../std-vn/src/index'
import audio from './index'

const plugins = [audio, vn]
const advance = { kind: 'action', name: 'advance' }

it('persistent channels are independent; sfx and voice only emit effects', () => {
  const game = runHeadless({
    script:
      '# start\n@music theme loop fade_in=0.2s\n@ambient rain\n@sfx bell\n@voice greeting\nPlaying\n@music next fade=0.3s\nReplaced\n@end',
    plugins,
  })
  expect(game.state.slices.audio).toEqual({
    music: { asset: 'theme', loop: true },
    ambient: { asset: 'rain', loop: false },
  })
  expect(game.state.clock.tick).toBe(0)
  game.input(advance)
  expect(game.state.slices.audio).toEqual({
    music: { asset: 'next', loop: false },
    ambient: { asset: 'rain', loop: false },
  })
  expect(game.state.clock.tick).toBe(0)
})

it.each(['music', 'ambient', 'voice', 'all'])(
  'stop %s affects only requested persistent channels',
  (channel) => {
    const game = runHeadless({
      script: `# start\n@music theme loop\n@ambient rain loop\n@voice greeting\n@stop ${channel} fade=0.2s\nStopped\n@end`,
      plugins,
    })
    expect(game.state.slices.audio).toEqual({
      music: channel === 'music' || channel === 'all' ? null : { asset: 'theme', loop: true },
      ambient: channel === 'ambient' || channel === 'all' ? null : { asset: 'rain', loop: true },
    })
    expect(game.state.clock.tick).toBe(0)
  },
)

it('fade effects can be awaited explicitly, including simultaneous fade-in and fade-out', () => {
  const game = runHeadless({
    script:
      '# start\n@music theme fade_in=0.2s fade=0.1s wait\nPlaying\n@ambient rain fade=0.3s wait\nRain\n@stop all fade=0.4s wait\nStopped\n@end',
    plugins,
  })
  expect(game.vm.nextTick()).toBe(200)
  game.vm.advance(200)
  expect(game.last('say')?.show).toMatchObject({ text: 'Playing' })
  game.input(advance)
  expect(game.vm.nextTick()).toBe(500)
  game.vm.advance(300)
  expect(game.last('say')?.show).toMatchObject({ text: 'Rain' })
  game.input(advance)
  expect(game.vm.nextTick()).toBe(900)
  game.vm.advance(400)
  expect(game.last('say')?.show).toMatchObject({ text: 'Stopped' })
})

it('all playback and stop effects describe their operation and assets', () => {
  const effects: { spec: JsonValue; duration: number }[] = []
  const observed = definePlugin({
    ...audio,
    setup(api) {
      audio.setup({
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
  })
  const game = runHeadless({
    script:
      '# start\n@music theme loop fade_in=0.1s fade=0.2s\n@ambient rain\n@sfx bell\n@voice line\n@stop voice fade=0.3s\n@end',
    plugins: [observed],
  })
  expect(game.status).toBe('ended')
  expect(effects).toEqual([
    {
      spec: { op: 'audio.music', asset: 'theme', loop: true, fade_in: 100, fade: 200 },
      duration: 200,
    },
    { spec: { op: 'audio.ambient', asset: 'rain', loop: false, fade_in: 0, fade: 0 }, duration: 0 },
    { spec: { op: 'audio.sfx', asset: 'bell' }, duration: 0 },
    { spec: { op: 'audio.voice', asset: 'line' }, duration: 0 },
    { spec: { op: 'audio.stop', channel: 'voice' }, duration: 300 },
  ])
})

it('representative audio script replays and restores channels across save points', () => {
  const setup = {
    script:
      '# start\n@music theme loop fade_in=0.1s wait\n@ambient rain loop\nPlaying\n@sfx bell\n@voice greeting\n@stop music fade=0.2s\nAmbient only\n@music second fade_in=0.1s\n@wait\nSecond\n@stop all\nSilent\n@end',
    plugins,
  }
  const game = runHeadless(setup)
  expect(game.drive([]).outcome).toBe('ended')
  expect(game.state.slices.audio).toEqual({ music: null, ambient: null })
  expect(checkReplay(game).ok).toBe(true)
  expect(checkSaveRoundTrip(setup, [])).toEqual({ ok: true, points: 4, failures: [] })
})
