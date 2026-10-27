export default {
  id: 'timer',
  setup(api) {
    api.command('timer', {
      args: {
        name: { type: 'string', positional: 0, required: true },
        duration: { type: 'duration', positional: 1 },
        stop: { type: 'bool', flag: true },
        hud: { type: 'enum', values: ['countdown'] },
      },
      body: 'clauses',
      events: { timeout: {} },
    })
  },
}
