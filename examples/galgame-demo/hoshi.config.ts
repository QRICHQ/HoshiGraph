import { defineGame } from '@hoshigraph/plugin-sdk'

export default defineGame({
  id: 'hoshigraph-galgame-demo',
  title: '放学后的雨',
  version: '0.1.0',
  plugins: [
    '@hoshigraph/plugin-std-vn',
    '@hoshigraph/plugin-std-stage',
    '@hoshigraph/plugin-std-audio',
  ],
  gallery: {
    cg: ['cg/umbrella', 'cg/omamori'],
    music: [{ asset: 'bgm/once_upon_a_time', title: 'Once Upon a Time' }],
    endings: { good: '约好了哦', normal: '明天见', bad: '没说出口的话' },
  },
})
