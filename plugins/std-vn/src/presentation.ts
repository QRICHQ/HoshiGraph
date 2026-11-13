import { type CommandDefinition, defineCommand } from '@hoshigraph/plugin-sdk'
import { plainText } from './text'

export const nvl: CommandDefinition = defineCommand({
  ai: { description: 'Execute a block of narrative script without extra state.' },
  flow: 'body',
  body: 'script',
  run: (ctx) => ctx.enterBody(),
  wake: (ctx, data, signal) => (signal.kind === 'childDone' ? ctx.done() : ctx.park(data)),
})
export const title: CommandDefinition = defineCommand({
  ai: { description: 'Emit a title effect and wait; default duration is 2000 ms.' },
  waits: true,
  args: {
    text: { type: 'text', positional: 0, required: true },
    duration: { type: 'duration', default: 2000 },
  },
  run(ctx) {
    ctx.effect(
      { op: 'vn.title', text: plainText(ctx.args.text) },
      { duration: Number(ctx.args.duration) },
    )
    return ctx.done()
  },
})
