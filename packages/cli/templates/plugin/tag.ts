import { definePlugin } from '@hoshigraph/plugin-sdk'

export default definePlugin({
  id: '__ID__',
  setup(api) {
    // In a line: {mark}some words{/mark}
    // Style it in theme/*.css: [data-hg-tags~='mark'] { color: #f9a; }
    api.tag('mark', { paired: true })
  },
})
