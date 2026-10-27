export default {
  id: 'stage',
  setup(api) {
    api.command('scene', {
      args: {
        background: { type: 'asset', kind: 'image', positional: 0, required: true },
        transition: { type: 'transition', preposition: 'with' },
      },
    })
    api.command('show', {
      args: {
        character: { type: 'character', positional: 0, required: true },
        position: { type: 'enum', values: ['left', 'center', 'right'], preposition: 'at' },
        transition: { type: 'transition', preposition: 'with' },
      },
    })
    api.command('hide', {
      args: {
        character: { type: 'character', positional: 0, required: true },
        transition: { type: 'transition', preposition: 'with' },
      },
    })
    api.command('shake', {
      args: {
        target: { type: 'string', positional: 0, required: true },
        strong: { type: 'bool', flag: true },
      },
    })
    api.command('flash', {
      args: {
        color: { type: 'any', positional: 0, required: true },
        duration: { type: 'duration', positional: 1, required: true },
      },
    })
    api.command('weather', {
      args: {
        weather: { type: 'enum', values: ['rain', 'snow', 'clear'], positional: 0, required: true },
        fade_in: { type: 'duration' },
      },
    })
    api.motion('jump', {})
    api.motion('bounce', {})
    api.motion('wave', {})
    api.motion('shake', {})
    api.motion('shiver', {})
    api.motion('nod', {})
    api.motion('tilt', {})
    api.motion('point', {})
    api.motion('sigh', {})
    api.motion('twitch', {})
    api.transition('fade', {})
    api.transition('dissolve', {})
  },
}
