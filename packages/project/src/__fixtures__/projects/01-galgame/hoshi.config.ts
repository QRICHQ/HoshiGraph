import { defineGame, type GameConfig } from '@hoshigraph/plugin-sdk'

const config: GameConfig = defineGame({
  title: '放学后的雨',
  version: '0.1.0',
  plugins: [
    '@hoshigraph/plugin-std-vn',
    '@hoshigraph/plugin-std-stage',
    '@hoshigraph/plugin-std-audio',
  ],
})

export default config
