export default {
  id: 'play',
  setup(api) {
    api.command('play', {
      args: {
        play: { type: 'play', positional: 0, required: true },
        digits: { type: 'number' },
        answer: { type: 'string' },
        visitor: { type: 'expr' },
      },
      returns: { type: 'any' },
    })
    api.command('screen', {
      args: { screen: { type: 'screen', positional: 0, required: true } },
      returns: { type: 'any' },
    })
  },
}
