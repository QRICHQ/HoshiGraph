import { definePlugin, type PluginDefinition } from '@hoshigraph/plugin-sdk'
import { channel, stop } from './channels'
import { oneShot } from './effects'

export type { AudioState } from './channels'

const audio: PluginDefinition = definePlugin({
  id: 'audio',
  setup(api) {
    api.slice('audio', { initial: { music: null, ambient: null } })
    api.command('music', channel('music'))
    api.command('ambient', channel('ambient'))
    api.command('sfx', oneShot('sfx'))
    api.command('voice', oneShot('voice'))
    api.command('stop', stop)
  },
})
export default audio
