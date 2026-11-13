export default {
  id: 'vn',
  setup(api) {
    function command(name, schema) {
      api.command(name, { ...schema, ...lifecycle(`vn.${name}`) })
    }
    command('say', {
      foreground: true,
      args: {
        text: { type: 'text', positional: 0, required: true },
        speaker: { type: 'character' },
        attrs: { type: 'attrs' },
        motions: { type: 'list', of: { type: 'motion' } },
        name: { type: 'text' },
      },
    })
    command('choice', {
      foreground: true,
      flow: 'select',
      args: { timeout: { type: 'duration' }, style: { type: 'enum', values: ['rebuttal'] } },
      body: 'clauses',
      items: { label: 'text', modifiers: ['if', 'once'] },
      events: { timeout: {} },
    })
    command('input', {
      foreground: true,
      args: {
        variable: { type: 'string', positional: 0, required: true },
        prompt: { type: 'text' },
        default: { type: 'text' },
      },
    })
    command('nvl', { flow: 'body', body: 'script' })
    command('title', { args: { text: { type: 'text', positional: 0, required: true } } })
  },
}

function lifecycle(op) {
  return {
    prompt(ctx) {
      if (op === 'vn.say') {
        const speaker = ctx.args.speaker
        return {
          kind: 'say',
          show: {
            speaker:
              speaker && typeof speaker === 'object' && 'name' in speaker
                ? (speaker.name ?? null)
                : null,
            text: flatten(ctx.args.text),
          },
          default: { kind: 'action', name: 'advance' },
        }
      }
      if (op === 'vn.choice') {
        const open = ctx.items.filter((i) => i.if && !i.spent)
        return {
          kind: 'choice',
          show: { options: open.map((i) => flatten(i.label)) },
          options: open.map((item, index) => ({
            label: flatten(item.label),
            input: { kind: 'choice', index },
          })),
        }
      }
      return null
    },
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

function flatten(value) {
  return Array.isArray(value)
    ? value
        .map((run) =>
          typeof run === 'object' && run !== null && 'text' in run ? String(run.text) : '',
        )
        .join('')
    : ''
}
