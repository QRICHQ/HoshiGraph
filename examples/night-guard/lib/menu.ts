import {
  type CommandDefinition,
  type CommandReadContext,
  type JsonObject,
  type JsonValue,
  type MountContext,
  plainText,
  type ReadonlyJson,
} from '@hoshigraph/plugin-sdk'

type ArgMap = NonNullable<CommandDefinition['args']>

export function isOpen(parked: ReadonlyJson<JsonValue>): boolean {
  return parked !== null && typeof parked === 'object' && 'open' in parked && parked.open === true
}

function available(item: CommandReadContext['items'][number]): boolean {
  return item.if && !item.spent
}

export function loopingMenu<const S extends ArgMap>(options: {
  ai: { description: string; pitfalls?: string[] }
  args: S
  mount: (ctx: MountContext, data: JsonValue) => void
  show?: (ctx: CommandReadContext) => JsonObject
}): CommandDefinition {
  return {
    ai: options.ai,
    args: { ...options.args, until: { type: 'bool', default: false, reactive: true } },
    foreground: true,
    flow: 'select',
    body: 'clauses',
    items: { label: 'text', modifiers: ['if', 'once'] },
    run(ctx) {
      if (ctx.args.until) return ctx.done()
      if (!ctx.items.some(available)) {
        ctx.diagnostic('Menu has no available items')
        return ctx.done()
      }
      return ctx.park({ open: true })
    },
    wake(ctx, data, signal) {
      if (signal.kind === 'childDone' || signal.kind === 'handled') {
        if (ctx.args.until || !ctx.items.some(available)) return ctx.done()
        return ctx.park({ open: true })
      }
      if (isOpen(data) && signal.kind === 'input' && signal.input.kind === 'choice') {
        const item = ctx.items.find((item) => item.id === signal.input.item && available(item))
        if (item) return ctx.enterItem(item.id)
      }
      return ctx.park(data)
    },
    mount: options.mount,
    prompt(ctx, data) {
      if (!isOpen(data)) return null
      const open = ctx.items.filter(available)
      return {
        kind: 'choice',
        show: {
          options: open.map((item) => ({
            text: plainText(item.label),
            chosen: ctx.isRead(item.id),
          })),
          ...options.show?.(ctx),
        },
        options: open.map((item) => ({
          label: plainText(item.label),
          input: { kind: 'choice', item: item.id },
        })),
      }
    },
  }
}
