export default {
  id: 'debate',
  setup(api) {
    api.command('debate', {
      args: { topic: { type: 'text', positional: 0, required: true }, timer: { type: 'duration' } },
      body: 'script',
      returns: { type: 'string' },
      events: { weak: { args: [{ type: 'string' }] }, timeout: {}, loop: {} },
    })
    api.command('present', {
      args: {
        collection: { type: 'string', positional: 0, required: true },
        prompt: { type: 'text' },
      },
      returns: { type: 'item' },
    })
    api.tag('weak', { paired: true, arg: { type: 'string', required: true } })
  },
}
