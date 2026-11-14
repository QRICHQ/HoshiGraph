import type { RenderFrame } from '@hoshigraph/core'
import { expect, it, vi } from 'vitest'
import { type AudioBackend, createAudioPlayer, diffAudio, type Sound } from './audio'

const scene = { music: { asset: 'theme', loop: true } }
const audio: RenderFrame['audio'] = {
  channels: scene,
  intents: [{ kind: 'play', channel: 'voice', asset: 'hello', at: 0 }],
}
it('keeps the same persistent asset across commits and restores, suppressing restored shots', () => {
  expect(diffAudio(scene, { ...audio, intents: [] }, 'live')).toEqual([])
  expect(diffAudio(scene, audio, 'restore')).toEqual([])
  expect(diffAudio(scene, audio, 'live')).toEqual([
    { kind: 'play', channel: 'voice', asset: 'hello' },
  ])
})
it('applies channel-specific cross-fades only in live mode and stops deleted channels', () => {
  const next: RenderFrame['audio'] = {
    channels: { music: { asset: 'next', loop: true } },
    intents: [{ kind: 'fade', channel: 'music', fadeIn: 20, fadeOut: 30, at: 0 }],
  }
  expect(diffAudio(scene, next, 'live')).toEqual([
    { kind: 'channel', channel: 'music', state: next.channels.music, fadeIn: 20, fadeOut: 30 },
  ])
  expect(diffAudio(scene, next, 'restore')).toEqual([
    { kind: 'channel', channel: 'music', state: next.channels.music, fadeIn: 0, fadeOut: 0 },
  ])
  expect(diffAudio(scene, { channels: { music: null }, intents: next.intents }, 'live')).toEqual([
    { kind: 'channel', channel: 'music', state: null, fadeIn: 20, fadeOut: 30 },
  ])
})
function backend(): { backend: AudioBackend; sounds: Sound[] } {
  const sounds: Sound[] = []
  return {
    sounds,
    backend: {
      unlock: vi.fn(),
      create: vi.fn(() => {
        const sound = {
          play: vi.fn(),
          volume: vi.fn(),
          loop: vi.fn(),
          fade: vi.fn(),
          dispose: vi.fn(),
          ended: vi.fn(),
        }
        sounds.push(sound)
        return sound
      }),
    },
  }
}
it('retains playback, updates volume, retires fading tracks on restore, and replaces voice', () => {
  const mock = backend(),
    player = createAudioPlayer(
      mock.backend,
      (name) => ({ theme: '/theme', next: '/next', hello: '/hello' })[name],
    )
  player.sync({ audio, mode: 'live' }, { musicVolume: 0.5 })
  expect(mock.sounds).toHaveLength(2)
  player.sync({ audio, mode: 'restore' }, { musicVolume: 0.2 })
  expect(mock.sounds).toHaveLength(2)
  expect(mock.sounds[0]?.volume).toHaveBeenLastCalledWith(0.2)
  expect(mock.sounds[1]?.dispose).toHaveBeenCalledOnce()
  player.sync(
    {
      audio: {
        channels: { music: { asset: 'next', loop: true } },
        intents: [{ kind: 'fade', channel: 'music', fadeIn: 50, fadeOut: 60, at: 0 }],
      },
      mode: 'live',
    },
    {},
  )
  expect(mock.sounds[0]?.fade).toHaveBeenCalledWith(0.2, 0, 60, expect.any(Function))
  expect(mock.sounds[2]?.fade).toHaveBeenCalledWith(0, 1, 50)
  player.sync(
    { audio: { channels: { music: { asset: 'next', loop: true } }, intents: [] }, mode: 'restore' },
    {},
  )
  expect(mock.sounds[0]?.dispose).toHaveBeenCalledOnce()
  player.sync({ audio, mode: 'live' }, {})
  player.sync({ audio, mode: 'live' }, {})
  expect(mock.sounds.at(-2)?.dispose).toHaveBeenCalledOnce()
  player.destroy()
  expect(mock.sounds.at(-1)?.dispose).toHaveBeenCalledOnce()
})
it('warns once and remains silent for missing assets', () => {
  const mock = backend(),
    warn = vi.fn(),
    player = createAudioPlayer(mock.backend, () => undefined, warn)
  player.sync({ audio, mode: 'live' }, {})
  player.sync({ audio, mode: 'live' }, {})
  expect(warn).toHaveBeenCalledTimes(2)
  expect(mock.sounds).toEqual([])
  player.unlock()
  expect(mock.backend.unlock).toHaveBeenCalledOnce()
})
