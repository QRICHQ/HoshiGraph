import { defineGame } from '@hoshigraph/plugin-sdk'

export default defineGame({
  id: '__ID__',
  title: '__TITLE__',
  version: '0.1.0',
  plugins: [
    '@hoshigraph/plugin-std-vn',
    '@hoshigraph/plugin-std-stage',
    '@hoshigraph/plugin-std-audio',
  ],
})
