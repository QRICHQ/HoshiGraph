import { definePlugin, type PluginDefinition } from '@hoshigraph/plugin-sdk'
import { hide, move, scene, show } from './characters'
import { camera, flash, shake, tint, weather } from './effects'
import { motions } from './motions'
import { initial, motion, setAppearance } from './state'
import { characterKey, view } from './view'

export type { StageService, StageState } from './state'

const stage: PluginDefinition = definePlugin({
  id: 'stage',
  setup(api) {
    api.slice('stage', { initial })
    api.provide('stage', {
      setAppearance,
      motion,
      key: (character: string) => `stage/${characterKey(character)}`,
    })
    api.view(view)
    for (const [name, command] of Object.entries({
      scene,
      show,
      hide,
      move,
      camera,
      shake,
      flash,
      tint,
      weather,
    }))
      api.command(name, command)
    // Presets with a sampler run in M2; the rest stay schema-only until they are implemented.
    for (const [name, def] of Object.entries(motions)) api.motion(name, def)
    for (const name of ['wave', 'tilt', 'point', 'sigh', 'twitch']) api.motion(name, {})
    for (const name of ['fade', 'dissolve', 'slide_in', 'wipe', 'pixelate'])
      api.transition(name, {})
  },
})
export default stage
