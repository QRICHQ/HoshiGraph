import {
  type CommandContext,
  type CommandDefinition,
  defineCommand,
  type Outcome,
  plainText,
} from '@hoshigraph/plugin-sdk'
import { mountChoice } from './render'

type Parked = { deadline: number | null; timedOut: boolean }
function park(ctx: CommandContext, data: Parked): Outcome {
  return ctx.park(
    data,
    data.deadline === null ? {} : { wakeAfter: Math.max(0, data.deadline - ctx.now) },
  )
}
export const choice: CommandDefinition = defineCommand({
  ai: {
    description: 'Choose a visible, unspent item, optionally with a timeout.',
    pitfalls: [
      'Items with false [if] conditions are hidden; [once] items disappear after selection.',
      'Only open items are numbered: `--choices` (one-based) and `{option}` (zero-based) skip hidden and spent items. Raw input is `{kind: "choice", item: <item id>}`.',
      'Timeout runs an available timeout handler, otherwise continues.',
    ],
  },
  foreground: true,
  flow: 'select',
  body: 'clauses',
  items: { label: 'text', modifiers: ['if', 'once'] },
  events: { timeout: {} },
  args: { timeout: { type: 'duration' }, style: { type: 'enum', values: ['rebuttal'] } },
  run(ctx) {
    const timeout = ctx.args.timeout
    if (!ctx.items.some((item) => item.if && !item.spent) && typeof timeout !== 'number') {
      ctx.diagnostic('Choice has no available items and no timeout')
      return ctx.done()
    }
    return park(ctx, {
      deadline: typeof timeout === 'number' ? ctx.now + timeout : null,
      timedOut: false,
    })
  },
  wake(ctx, data, signal) {
    if (signal.kind === 'childDone' || signal.kind === 'handled') return ctx.done()
    const parked = data as Parked
    if (signal.kind === 'timer') {
      if (!ctx.handlers.some((handler) => handler.event === 'timeout' && handler.available))
        return ctx.done()
      ctx.emit('timeout')
      return ctx.park({ deadline: null, timedOut: true })
    }
    if (!parked.timedOut && signal.kind === 'input' && signal.input.kind === 'choice') {
      const item = ctx.items.find((item) => item.id === signal.input.item && item.if && !item.spent)
      if (item) return ctx.enterItem(item.id)
    }
    return park(ctx, parked)
  },
  mount: mountChoice,
  prompt(ctx) {
    const open = ctx.items.filter((item) => item.if && !item.spent)
    return {
      kind: 'choice',
      show: {
        options: open.map((item) => ({ text: plainText(item.label), chosen: ctx.isRead(item.id) })),
      },
      options: open.map((item) => ({
        label: plainText(item.label),
        input: { kind: 'choice', item: item.id },
      })),
    }
  },
})
