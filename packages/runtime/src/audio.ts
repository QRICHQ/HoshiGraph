import type {
  AudioChannelState,
  AudioScene,
  JsonObject,
  ReadonlyJson,
  RenderFrame,
} from '@hoshigraph/core'

export type AudioChange =
  | {
      kind: 'channel'
      channel: string
      state: AudioChannelState | null
      fadeIn: number
      fadeOut: number
    }
  | { kind: 'play'; channel: string; asset: string }
  | { kind: 'stop'; channel: string; fade: number }

/** Asset identity, rather than revision or restore mode, controls persistent playback. */
export function diffAudio(
  previous: AudioScene,
  audio: RenderFrame['audio'],
  mode: RenderFrame['mode'],
): AudioChange[] {
  const changes: AudioChange[] = []
  for (const channel of new Set([...Object.keys(previous), ...Object.keys(audio.channels)])) {
    const before = previous[channel],
      after = audio.channels[channel] ?? null
    if (before?.asset === after?.asset && before?.loop === after?.loop) continue
    const fade =
      mode === 'live'
        ? audio.intents.findLast((i) => i.kind === 'fade' && i.channel === channel)
        : undefined
    changes.push({
      kind: 'channel',
      channel,
      state: after,
      fadeIn: fade?.kind === 'fade' ? fade.fadeIn : 0,
      fadeOut: fade?.kind === 'fade' ? fade.fadeOut : 0,
    })
  }
  if (mode === 'live')
    for (const intent of audio.intents) {
      if (intent.kind === 'play')
        changes.push({ kind: 'play', channel: intent.channel, asset: intent.asset })
      if (intent.kind === 'stop' && !Object.hasOwn(audio.channels, intent.channel))
        changes.push({ kind: 'stop', channel: intent.channel, fade: intent.fade })
    }
  return changes
}

/** Small backend boundary; tests and other shells need no Howler dependency. */
export interface Sound {
  play(): void
  volume(value: number): void
  loop(value: boolean): void
  fade(from: number, to: number, milliseconds: number, done?: () => void): void
  dispose(): void
  ended(done: () => void): void
}
export interface AudioBackend {
  create(url: string): Sound
  unlock(): void
}
export interface AudioPlayer {
  sync(frame: Pick<RenderFrame, 'audio' | 'mode'>, preferences: ReadonlyJson<JsonObject>): void
  unlock(): void
  destroy(): void
}
interface Playing {
  sound: Sound
  channel: string
  asset: string
  volume: number
}

export function createAudioPlayer(
  backend: AudioBackend,
  /** Logical asset name → URL; a function so a hot reload's new manifest is seen (D165). */
  assets: (name: string) => string | undefined,
  warn: (message: string) => void = console.warn,
): AudioPlayer {
  let previous: AudioScene = {}
  const channels = new Map<string, Playing>(),
    shots = new Set<Playing>(),
    fading = new Set<Playing>(),
    warned = new Set<string>()
  const volume = (channel: string, preferences: ReadonlyJson<JsonObject>): number => {
    const value = preferences[`${channel}Volume`]
    return typeof value === 'number' ? Math.max(0, Math.min(1, value)) : 1
  }
  function dispose(p: Playing): void {
    p.sound.dispose()
    shots.delete(p)
    fading.delete(p)
  }
  function stop(p: Playing, ms: number): void {
    shots.delete(p)
    if (ms > 0) {
      fading.add(p)
      p.sound.fade(p.volume, 0, ms, () => dispose(p))
    } else dispose(p)
  }
  function start(
    channel: string,
    asset: string,
    loop: boolean,
    fade: number,
    preferences: ReadonlyJson<JsonObject>,
  ): Playing | undefined {
    const url = assets(asset)
    if (!url) {
      if (!warned.has(asset)) {
        warned.add(asset)
        warn(`Missing audio asset: ${asset}`)
      }
      return undefined
    }
    const sound = backend.create(url),
      gain = volume(channel, preferences)
    const p = { sound, channel, asset, volume: gain }
    sound.loop(loop)
    sound.volume(fade > 0 ? 0 : gain)
    sound.play()
    if (fade > 0) sound.fade(0, gain, fade)
    return p
  }
  return {
    unlock: () => backend.unlock(),
    sync(frame, preferences) {
      if (frame.mode === 'restore') {
        for (const p of [...shots, ...fading]) dispose(p)
      }
      for (const change of diffAudio(previous, frame.audio, frame.mode)) {
        if (change.kind === 'channel') {
          const old = channels.get(change.channel)
          // A loop flag change must not restart the same asset either.
          if (old && old.asset === change.state?.asset) {
            old.sound.loop(change.state.loop)
            continue
          }
          if (old) {
            channels.delete(change.channel)
            stop(old, change.fadeOut)
          }
          if (change.state) {
            const p = start(
              change.channel,
              change.state.asset,
              change.state.loop,
              change.fadeIn,
              preferences,
            )
            if (p) channels.set(change.channel, p)
          }
        } else if (change.kind === 'stop') {
          for (const p of [...shots]) if (p.channel === change.channel) stop(p, change.fade)
        } else {
          if (change.channel === 'voice')
            for (const p of [...shots]) if (p.channel === 'voice') dispose(p)
          const p = start(change.channel, change.asset, false, 0, preferences)
          if (p) {
            shots.add(p)
            p.sound.ended(() => dispose(p))
          }
        }
      }
      for (const p of [...channels.values(), ...shots]) {
        const gain = volume(p.channel, preferences)
        if (gain !== p.volume || frame.mode === 'restore') {
          p.sound.volume(gain)
          p.volume = gain
        }
      }
      previous = structuredClone(frame.audio.channels)
    },
    destroy() {
      for (const p of [...channels.values(), ...shots, ...fading]) dispose(p)
      channels.clear()
      previous = {}
    },
  }
}
