import { type CommandDefinition, defineCommand, type ReadonlyValue } from '@hoshigraph/plugin-sdk'
import type { StageService } from '@hoshigraph/plugin-std-stage'
import { plainText, segments, textSpeed } from './text'

type Parked = { segment: number; since: number; complete: boolean }
const advance = { kind: 'action', name: 'advance' }

export function say(stage: StageService | undefined): CommandDefinition {
  return defineCommand({
    ai: {
      description: 'Show dialogue and wait for advance input.',
      pitfalls: [
        'textSpeed is milliseconds per code point; only finite positive numbers delay text.',
        'An early advance completes the segment; {w} starts another click segment.',
        'Inline motions and commands do not execute in M1.',
      ],
    },
    foreground: true,
    args: {
      text: { type: 'text', positional: 0, required: true },
      speaker: { type: 'character' },
      attrs: { type: 'attrs' },
      motions: { type: 'list', of: { type: 'motion' } },
      name: { type: 'text' },
    },
    run(ctx) {
      const speaker = ctx.args.speaker as { name: string; attrs?: readonly string[] } | undefined
      if (speaker && stage) {
        const attrs = [...(speaker.attrs ?? []), ...((ctx.args.attrs ?? []) as readonly string[])]
        if (attrs.length) stage.setAppearance(ctx, speaker.name, attrs)
        for (const motion of (ctx.args.motions ?? []) as readonly {
          call: string
          args: readonly ReadonlyValue[]
        }[])
          stage.motion(ctx, speaker.name, motion.call, motion.args)
      }
      const parts = segments(ctx.args.text, textSpeed(ctx.settings.textSpeed))
      return ctx.park({ segment: 0, since: ctx.now, complete: parts[0]?.duration === 0 })
    },
    wake(ctx, data, signal) {
      if (
        signal.kind !== 'input' ||
        signal.input.kind !== 'action' ||
        signal.input.name !== 'advance'
      )
        return ctx.park(data)
      const parked = data as Parked
      const parts = segments(ctx.args.text, textSpeed(ctx.settings.textSpeed))
      if (!parked.complete && ctx.now - parked.since < (parts[parked.segment]?.duration ?? 0))
        return ctx.park({ ...parked, complete: true })
      const next = parked.segment + 1
      if (next >= parts.length) return ctx.done()
      return ctx.park({ segment: next, since: ctx.now, complete: parts[next]?.duration === 0 })
    },
    prompt(ctx, data) {
      const { segment } = data as Parked
      const character = (ctx.args.speaker as { name: string } | undefined)?.name ?? null
      const speaker =
        ctx.args.name !== undefined
          ? plainText(ctx.args.name)
          : character === null
            ? null
            : ((Object.hasOwn(ctx.characters, character)
                ? ctx.characters[character]?.name
                : undefined) ?? character)
      return {
        kind: 'say',
        show: {
          speaker,
          character,
          text: segments(ctx.args.text)
            .slice(0, segment + 1)
            .map((part) => part.text)
            .join(''),
        },
        default: advance,
      }
    },
  })
}
