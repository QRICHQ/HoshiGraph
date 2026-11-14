import { type CommandDefinition, defineCommand } from '@hoshigraph/plugin-sdk'

export function oneShot(name: 'sfx' | 'voice'): CommandDefinition {
  return defineCommand({
    inline: true,
    ai: { description: `Emit a one-shot ${name} effect without storing channel state.` },
    args: { asset: { type: 'asset', kind: 'audio', positional: 0, required: true } },
    run(ctx) {
      ctx.effect({ op: `audio.${name}`, asset: String(ctx.args.asset) }, { duration: 0 })
      return ctx.done()
    },
  })
}
