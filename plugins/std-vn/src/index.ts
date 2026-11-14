import { definePlugin, type PluginDefinition } from '@hoshigraph/plugin-sdk'
import type { StageService } from '@hoshigraph/plugin-std-stage'
import { choice } from './choice'
import { input } from './input'
import { nvl, title } from './presentation'
import { say } from './say'

const vn: PluginDefinition = definePlugin({
  id: 'vn',
  setup(api) {
    api.setting('textSpeed', {
      type: 'number',
      default: 30,
      min: 0,
      max: 100,
      step: 1,
      label: '逐字间隔（毫秒）',
      group: '文字',
      logic: true,
    })
    api.command('say', say(api.useOptional<StageService>('stage')))
    api.command('choice', choice)
    api.command('input', input)
    api.command('nvl', nvl)
    api.command('title', title)
  },
})
export default vn
