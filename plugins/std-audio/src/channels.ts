import { type CommandDefinition, defineCommand } from '@hoshigraph/plugin-sdk'

export type AudioState = {
  music: { asset: string; loop: boolean } | null
  ambient: { asset: string; loop: boolean } | null
}
export function channel(name: 'music' | 'ambient'): CommandDefinition {
  return defineCommand({
    ai: {
      description: `Play the ${name} channel with optional looping and fades.`,
      pitfalls: ['Replaces only this channel; fades do not wait unless wait is specified.'],
    },
    args: {
      asset: { type: 'asset', kind: 'audio', positional: 0, required: true },
      loop: { type: 'bool', flag: true },
      fade_in: { type: 'duration' },
      fade: { type: 'duration' },
    },
    run(ctx) {
      const value = { asset: String(ctx.args.asset), loop: ctx.args.loop === true }
      ctx.update('audio', (draft) => {
        ;(draft as AudioState)[name] = value
      })
      const fadeIn = Number(ctx.args.fade_in ?? 0)
      const fade = Number(ctx.args.fade ?? 0)
      ctx.effect(
        { op: `audio.${name}`, ...value, fade_in: fadeIn, fade },
        { duration: Math.max(fadeIn, fade) },
      )
      return ctx.done()
    },
  })
}
export const stop: CommandDefinition = defineCommand({
  ai: {
    description: 'Stop music, ambient, voice, or all channels, optionally fading out.',
    pitfalls: ['Voice has no persistent slice; all clears both persistent channels.'],
  },
  args: {
    channel: {
      type: 'enum',
      values: ['music', 'ambient', 'voice', 'all'],
      positional: 0,
      required: true,
    },
    fade: { type: 'duration' },
  },
  run(ctx) {
    const channel = String(ctx.args.channel)
    ctx.update('audio', (draft) => {
      const state = draft as AudioState
      if (channel === 'music' || channel === 'all') state.music = null
      if (channel === 'ambient' || channel === 'all') state.ambient = null
    })
    ctx.effect({ op: 'audio.stop', channel }, { duration: Number(ctx.args.fade ?? 0) })
    return ctx.done()
  },
})
