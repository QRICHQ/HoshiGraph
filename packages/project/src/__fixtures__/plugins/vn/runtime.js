export default {
  id: 'vn',
  setup(api) {
    api.command('say', {
      foreground: true,
      args: {
        text: { type: 'text', positional: 0, required: true },
        speaker: { type: 'character' },
        attrs: { type: 'attrs' },
        motions: { type: 'list', of: { type: 'motion' } },
        name: { type: 'text' },
      },
    })
    api.command('choice', {
      foreground: true,
      flow: 'select',
      args: { timeout: { type: 'duration' }, style: { type: 'enum', values: ['rebuttal'] } },
      body: 'clauses',
      items: { label: 'text', modifiers: ['if', 'once'] },
      events: { timeout: {} },
    })
    api.command('input', {
      foreground: true,
      args: {
        variable: { type: 'string', positional: 0, required: true },
        prompt: { type: 'text' },
        default: { type: 'text' },
      },
    })
    api.command('nvl', { flow: 'body', body: 'script' })
    api.command('title', { args: { text: { type: 'text', positional: 0, required: true } } })
  },
}
