import { defineGame } from '@hoshigraph/plugin-sdk'

export default defineGame({
  id: 'hoshigraph-night-guard',
  title: '夜班守则',
  version: '0.1.0',
  plugins: [
    '@hoshigraph/plugin-std-vn',
    '@hoshigraph/plugin-std-stage',
    '@hoshigraph/plugin-std-audio',
  ],
  screens: { title: { background: 'bg/title' } },
  gallery: {
    endings: { dawn: '平安的早晨', cold: '门外的人', inside: '里面的敲门声' },
  },
})
