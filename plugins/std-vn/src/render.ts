/** std-vn UI (D159, D160): props for the standard dialog slots, recomputed after every commit. */
import type {
  CharacterValue,
  ChoiceProps,
  MountContext,
  MountView,
  ReadContext,
  ReadonlyJson,
  ScheduledRun,
  TextboxProps,
} from '@hoshigraph/plugin-sdk'
import { plainText } from '@hoshigraph/plugin-sdk'
import { schedule, textSpeed } from './text'

/** Display name: `as` override, the character table name, then the id; `null` for narration. */
export function speakerOf(ctx: Pick<ReadContext, 'characters'> & { args: MountView['args'] }): {
  speaker: string | null
  character: string | null
} {
  const character = (ctx.args.speaker as ReadonlyJson<CharacterValue> | undefined)?.name ?? null
  if (ctx.args.name !== undefined) return { speaker: plainText(ctx.args.name), character }
  if (character === null) return { speaker: null, character }
  const table = Object.hasOwn(ctx.characters, character) ? ctx.characters[character] : undefined
  return { speaker: table?.name ?? character, character }
}

/** Mount the textbox; `motion` plays an inline `{~motion}` on the speaker's stage node. */
export function mountTextbox(
  ctx: MountContext,
  motionKey: ((character: string) => string) | undefined,
): void {
  const stage = ctx.stage
  ctx.ui.mount('dialog.textbox', (v): TextboxProps => {
    const parked = v.parked as { segment: number; since: number; complete: boolean }
    const { speaker, character } = speakerOf(v)
    const segments = schedule(v.args.text, textSpeed(v.settings.textSpeed))
    // Earlier segments are already on screen: mark them as past (`at < 0`, D160).
    const runs: ScheduledRun[] = segments
      .slice(0, parked.segment)
      .flatMap((segment) =>
        segment.runs.map((run) =>
          'until' in run ? { ...run, at: -1, until: -1 } : { ...run, at: -1 },
        ),
      )
    runs.push(...(segments[parked.segment]?.runs ?? []))
    const definition =
      character !== null && Object.hasOwn(v.definitions.characters, character)
        ? v.definitions.characters[character]
        : undefined
    return {
      speaker,
      character,
      color: definition?.color ?? null,
      runs,
      since: parked.since,
      complete: parked.complete,
      read: v.isRead(v.node.id),
      onMotion(name, args) {
        if (character !== null && motionKey) stage.motion(motionKey(character), name, args)
      },
    }
  })
}

export function mountChoice(ctx: MountContext): void {
  const dispatch = ctx.dispatch
  ctx.ui.mount('dialog.choice', (v): ChoiceProps | null => {
    // Hidden while a chosen item's body or the timeout handler runs (parked data is replaced).
    const parked = v.parked as { deadline: number | null; timedOut: boolean } | null
    if (!parked || typeof parked !== 'object' || !('deadline' in parked) || parked.timedOut)
      return null
    const timeout = v.args.timeout
    return {
      options: v.items
        .filter((item) => item.if && !item.spent)
        .map((item) => ({
          runs: schedule(item.label).flatMap((segment) => segment.runs),
          chosen: v.isRead(item.id),
          select: () => dispatch({ kind: 'choice', item: item.id }),
        })),
      timeout:
        parked.deadline !== null && typeof timeout === 'number'
          ? { since: parked.deadline - timeout, deadline: parked.deadline }
          : null,
      style: typeof v.args.style === 'string' ? v.args.style : null,
    }
  })
}
