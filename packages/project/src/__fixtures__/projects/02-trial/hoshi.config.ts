import { defineGame, type GameConfig } from '@hoshigraph/plugin-sdk'

const config: GameConfig = defineGame({
  title: '音乐教室审判',
  version: '0.1.0',
  entry: { label: 'trial_start' },
  plugins: [
    '@hoshigraph/plugin-std-vn',
    '@hoshigraph/plugin-std-stage',
    '@hoshigraph/plugin-std-audio',
    '@hoshigraph/fixture-plugin-debate',
  ],
})

export default config
