/** std-audio rendering (D157): persistent channels from the slice, one-shots from effects. */
import {
  type AudioScene,
  type ReadonlyValue,
  sliceOf,
  type ViewDefinition,
} from '@hoshigraph/plugin-sdk'
import type { AudioState } from './channels'

const audio = sliceOf<AudioState>('audio')
const PERSISTENT = ['music', 'ambient'] as const

export const view: ViewDefinition = {
  audio(v): AudioScene {
    const state = audio.read(v)
    return {
      music: state.music ? { ...state.music } : null,
      ambient: state.ambient ? { ...state.ambient } : null,
    }
  },
  effect(spec, fx) {
    if (!isRecord(spec)) return
    const number = (value: unknown) => (typeof value === 'number' ? value : 0)
    switch (spec.op) {
      case 'audio.music':
      case 'audio.ambient':
        fx.audio.fade(spec.op.slice('audio.'.length), number(spec.fade_in), number(spec.fade))
        return
      case 'audio.sfx':
      case 'audio.voice':
        fx.audio.play(spec.op === 'audio.sfx' ? 'sfx' : 'voice', String(spec.asset))
        return
      case 'audio.stop': {
        const channel = String(spec.channel)
        // Persistent channels stop through the state change; the intent only carries the fade.
        for (const name of PERSISTENT)
          if (channel === name || channel === 'all') fx.audio.fade(name, 0, fx.duration)
        if (channel === 'voice' || channel === 'all') fx.audio.stop('voice', fx.duration)
        return
      }
    }
  },
}

function isRecord(value: unknown): value is { readonly [key: string]: ReadonlyValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
