import { definePlugin, type PluginDefinition } from '@hoshigraph/plugin-sdk'
import { channel, stop } from './channels'
import { oneShot } from './effects'
import { view } from './view'

export type { AudioState } from './channels'

const audio: PluginDefinition = definePlugin({
  id: 'audio',
  setup(api) {
    for (const [name, label] of [
      ['musicVolume', '音乐音量'],
      ['sfxVolume', '音效音量'],
      ['voiceVolume', '语音音量'],
      ['ambientVolume', '环境音量'],
    ] as const)
      api.setting(name, {
        type: 'number',
        default: 1,
        min: 0,
        max: 1,
        step: 0.05,
        label,
        group: 'audio',
      })
    api.slice('audio', { initial: { music: null, ambient: null } })
    api.view(view)
    api.command('music', channel('music'))
    api.command('ambient', channel('ambient'))
    api.command('sfx', oneShot('sfx'))
    api.command('voice', oneShot('voice'))
    api.command('stop', stop)
  },
})
export default audio
