import { defineGame, type GameConfig } from '@hoshigraph/plugin-sdk'

const config: GameConfig = defineGame({
  title: '放学后的雨',
  version: '0.1.0',
  plugins: [
    '@hoshigraph/fixture-plugin-vn',
    '@hoshigraph/fixture-plugin-stage',
    '@hoshigraph/fixture-plugin-audio',
  ],
})

export default config
