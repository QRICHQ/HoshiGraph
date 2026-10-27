import { defineGame, type GameConfig } from '@hoshigraph/plugin-sdk'

const config: GameConfig = defineGame({
  title: '密室逃脱',
  version: '0.1.0',
  plugins: [
    '@hoshigraph/fixture-plugin-vn',
    '@hoshigraph/fixture-plugin-stage',
    '@hoshigraph/fixture-plugin-audio',
    '@hoshigraph/fixture-plugin-room',
    '@hoshigraph/fixture-plugin-timer',
    '@hoshigraph/fixture-plugin-play',
    '@hoshigraph/fixture-plugin-inventory',
  ],
})

export default config
