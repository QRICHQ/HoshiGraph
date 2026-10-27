import { defineGame, type GameConfig } from '@hoshigraph/plugin-sdk'

const config: GameConfig = defineGame({
  title: '伪人来访',
  version: '0.1.0',
  plugins: [
    '@hoshigraph/fixture-plugin-vn',
    '@hoshigraph/fixture-plugin-stage',
    '@hoshigraph/fixture-plugin-audio',
    '@hoshigraph/fixture-plugin-play',
    '@hoshigraph/fixture-plugin-effects',
  ],
})

export default config
