import { defineGame, type GameConfig } from '@hoshigraph/plugin-sdk'

const config: GameConfig = defineGame({
  title: '音乐教室审判',
  version: '0.1.0',
  entry: { label: 'trial_start' },
  plugins: [
    '@hoshigraph/fixture-plugin-vn',
    '@hoshigraph/fixture-plugin-stage',
    '@hoshigraph/fixture-plugin-audio',
    '@hoshigraph/fixture-plugin-debate',
  ],
})

export default config
