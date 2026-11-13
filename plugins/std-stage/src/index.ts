import { definePlugin, type PluginDefinition } from '@hoshigraph/plugin-sdk'
import { hide, move, scene, show } from './characters'
import { camera, flash, shake, tint, weather } from './effects'
import { initial, motion, setAppearance } from './state'

export type { StageService, StageState } from './state'

const stage: PluginDefinition = definePlugin({
  id: 'stage',
  setup(api) {
    api.slice('stage', { initial })
    api.provide('stage', { setAppearance, motion })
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
    for (const name of [
      'jump',
      'bounce',
      'wave',
      'shake',
      'shiver',
      'nod',
      'tilt',
      'point',
      'sigh',
      'twitch',
    ])
      api.motion(name, {})
    for (const name of ['fade', 'dissolve', 'slide_in', 'wipe', 'pixelate'])
      api.transition(name, {})
  },
})
export default stage
