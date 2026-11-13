import { type CommandDefinition, defineCommand } from '@hoshigraph/plugin-sdk'
import { plainText } from './text'

export const nvl: CommandDefinition = defineCommand({
  flow: 'body',
  body: 'script',
  run: (ctx) => ctx.enterBody(),
  wake: (ctx, data, signal) => (signal.kind === 'childDone' ? ctx.done() : ctx.park(data)),
})
export const title: CommandDefinition = defineCommand({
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
