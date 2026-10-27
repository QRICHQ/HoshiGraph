export default {
  id: 'room',
  setup(api) {
    api.command('room', {
      flow: 'resolve',
      args: {
        name: { type: 'string', positional: 0, required: true },
        bg: { type: 'asset', kind: 'image' },
      },
      body: 'clauses',
      events: { enter: {}, idle: { args: [{ type: 'duration' }] } },
    })
    api.command('hotspot', {
      parent: ['room.room'],
      args: {
        name: { type: 'string', positional: 0, required: true },
        mask: { type: 'asset', kind: 'mask' },
        area: { type: 'shape', prop: true },
        sprite: { type: 'asset', kind: 'image', prop: true, reactive: true },
        cursor: { type: 'enum', values: ['pointer', 'look', 'back'], prop: true },
      },
      modifiers: ['if'],
      body: 'clauses',
      events: { click: {}, use: { args: [{ type: 'item', wildcard: true }] }, hover: {} },
    })
  },
}
