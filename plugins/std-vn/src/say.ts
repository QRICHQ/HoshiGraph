import {
  type CallValue,
  type CharacterValue,
  type CommandDefinition,
  defineCommand,
  type ReadonlyJson,
} from '@hoshigraph/plugin-sdk'
import type { StageService } from '@hoshigraph/plugin-std-stage'
import { mountTextbox, speakerOf } from './render'
import { segments, textSpeed } from './text'

type Parked = { segment: number; since: number; complete: boolean }
const advance = { kind: 'action', name: 'advance' }

export function say(stage: StageService | undefined): CommandDefinition {
  return defineCommand({
    ai: {
      description: 'Show dialogue and wait for advance input.',
      pitfalls: [
        'textSpeed is milliseconds per code point; only finite positive numbers delay text.',
        'An early advance completes the segment; {w} starts another click segment.',
        'Inline {~motion} and {@command} only render (D163); they never change state.',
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
      const speaker = ctx.args.speaker as ReadonlyJson<CharacterValue> | undefined
      if (speaker && stage) {
        const attrs = [...(speaker.attrs ?? []), ...((ctx.args.attrs ?? []) as readonly string[])]
        if (attrs.length) stage.setAppearance(ctx, speaker.name, attrs)
        for (const motion of (ctx.args.motions ?? []) as ReadonlyJson<CallValue[]>)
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
    mount(ctx) {
      mountTextbox(ctx, stage?.key)
    },
    prompt(ctx, data) {
      const { segment, since, complete } = data as Parked
      const parts = segments(ctx.args.text, textSpeed(ctx.settings.textSpeed))
      const { speaker, character } = speakerOf(ctx)
      return {
        kind: 'say',
        show: {
          speaker,
          character,
          text: parts
            .slice(0, segment + 1)
            .map((part) => part.text)
            .join(''),
        },
        default: advance,
        // The engine uses integer ticks; ceil is the first tick satisfying wake's duration check.
        ready: since + (complete ? 0 : Math.ceil(parts[segment]?.duration ?? 0)),
      }
    },
  })
}
