export default {
  id: 'audio',
  setup(api) {
    api.command('music', {
      args: {
        asset: { type: 'asset', kind: 'audio', positional: 0, required: true },
        loop: { type: 'bool', flag: true },
        fade_in: { type: 'duration' },
        fade: { type: 'duration' },
      },
    })
    api.command('sfx', {
      args: { asset: { type: 'asset', kind: 'audio', positional: 0, required: true } },
    })
  },
}
