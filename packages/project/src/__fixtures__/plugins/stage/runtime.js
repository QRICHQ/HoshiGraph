export default {
  id: 'stage',
  setup(api) {
    function command(name, schema) {
      api.command(name, { ...schema, ...lifecycle(`stage.${name}`) })
    }
    command('scene', {
      args: {
        background: { type: 'asset', kind: 'image', positional: 0, required: true },
        transition: { type: 'transition', preposition: 'with' },
      },
    })
    command('show', {
      args: {
        character: { type: 'character', positional: 0, required: true },
        position: { type: 'enum', values: ['left', 'center', 'right'], preposition: 'at' },
        transition: { type: 'transition', preposition: 'with' },
      },
    })
    command('hide', {
      args: {
        character: { type: 'character', positional: 0, required: true },
        transition: { type: 'transition', preposition: 'with' },
      },
    })
    command('shake', {
      args: {
        target: { type: 'string', positional: 0, required: true },
        strong: { type: 'bool', flag: true },
      },
    })
    command('flash', {
      args: {
        color: { type: 'any', positional: 0, required: true },
        duration: { type: 'duration', positional: 1, required: true },
      },
    })
    command('weather', {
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

function lifecycle(op) {
  return {
    run(ctx) {
      if (op === 'vn.say') return ctx.park(null)
      if (op === 'vn.choice')
        return ctx.park(
          null,
          typeof ctx.args.timeout === 'number' ? { wakeAfter: ctx.args.timeout } : {},
        )
      if (op === 'vn.nvl') return ctx.enterBody()
      if (op === 'vn.input') {
        ctx.update('vars', (vars) => {
          vars[String(ctx.args.variable)] = '悠'
        })
        return ctx.done()
      }
      const transition = ctx.args.transition
      const ms =
        transition &&
        typeof transition === 'object' &&
        !Array.isArray(transition) &&
        'args' in transition &&
        Array.isArray(transition.args)
          ? Number(transition.args[0])
          : Number(ctx.args.duration ?? ctx.args.fade_in ?? ctx.args.fade ?? 0)
      ctx.effect({ op }, { duration: ms })
      return ctx.done()
    },
    wake(ctx, data, signal) {
      if (signal.kind === 'childDone' || signal.kind === 'handled') return ctx.done()
      if (
        op === 'vn.say' &&
        signal.kind === 'input' &&
        signal.input.kind === 'action' &&
        signal.input.name === 'advance'
      )
        return ctx.done()
      if (op === 'vn.choice' && signal.kind === 'timer') {
        if (!ctx.handlers.some((h) => h.event === 'timeout' && h.available)) return ctx.done()
        ctx.emit('timeout')
        return ctx.park(data)
      }
      if (op === 'vn.choice' && signal.kind === 'input' && signal.input.kind === 'choice') {
        const item = ctx.items.filter((i) => i.if && !i.spent)[Number(signal.input.index)]
        if (item) return ctx.enterItem(item.id)
      }
      return ctx.park(data)
    },
  }
}
