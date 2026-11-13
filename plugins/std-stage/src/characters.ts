import { type CommandDefinition, defineCommand, type ReadonlyJson } from '@hoshigraph/plugin-sdk'
import { characterRef, type StageState, setAppearance, transition, update } from './state'

export const scene: CommandDefinition = defineCommand({
  ai: {
    description: 'Set the background and clear shown characters, preserving appearance.',
    pitfalls: ['Waits for the transition by default.'],
  },
  waits: true,
  args: {
    background: { type: 'asset', kind: 'image', positional: 0, required: true },
    transition: { type: 'transition', preposition: 'with' },
  },
  run(ctx) {
    const background = String(ctx.args.background)
    update(ctx, (draft) => {
      draft.background = background
      draft.shown = []
    })
    transition(ctx, 'stage.scene', background)
    return ctx.done()
  },
})
export const show: CommandDefinition = defineCommand({
  ai: {
    description:
      'Show a character, merging attributes by group and updating position and layer in place.',
  },
  waits: true,
  args: {
    character: { type: 'character', positional: 0, required: true },
    position: {
      type: 'enum',
      values: ['left', 'center', 'right'],
      preposition: 'at',
      default: 'center',
    },
    transition: { type: 'transition', preposition: 'with' },
    layer: { type: 'enum', values: ['bg', 'main', 'fg'], default: 'main' },
  },
  run(ctx) {
    const character = characterRef(ctx.args.character)
    setAppearance(ctx, character.name, character.attrs)
    update(ctx, (draft) => {
      const next = {
        character: character.name,
        position: String(ctx.args.position),
        layer: String(ctx.args.layer),
      }
      const index = draft.shown.findIndex((entry) => entry.character === character.name)
      if (index < 0) draft.shown.push(next)
      else draft.shown[index] = next
    })
    transition(ctx, 'stage.show', character.name)
    return ctx.done()
  },
})
export const hide: CommandDefinition = defineCommand({
  ai: {
    description: 'Remove a shown character while preserving appearance; waits for the transition.',
  },
  waits: true,
  args: {
    character: { type: 'character', positional: 0, required: true },
    transition: { type: 'transition', preposition: 'with' },
  },
  run(ctx) {
    const character = characterRef(ctx.args.character)
    update(ctx, (draft) => {
      draft.shown = draft.shown.filter((entry) => entry.character !== character.name)
    })
    transition(ctx, 'stage.hide', character.name)
    return ctx.done()
  },
})
export const move: CommandDefinition = defineCommand({
  ai: {
    description: 'Move a shown character to a position and wait for the duration.',
    pitfalls: [
      'The character must already be shown; otherwise reports a diagnostic and ignores the move.',
    ],
  },
  waits: true,
  args: {
    character: { type: 'character', positional: 0, required: true },
    position: {
      type: 'enum',
      values: ['left', 'center', 'right'],
      preposition: 'to',
      required: true,
    },
    duration: { type: 'duration', positional: 1, default: 0 },
  },
  run(ctx) {
    const character = characterRef(ctx.args.character)
    const position = String(ctx.args.position)
    const state = ctx.slice('stage') as ReadonlyJson<StageState>
    if (!state.shown.some((entry) => entry.character === character.name)) {
      ctx.diagnostic(`Cannot move character '${character.name}' because it is not shown`)
      return ctx.done()
    }
    update(ctx, (draft) => {
      const entry = draft.shown.find((entry) => entry.character === character.name)
      if (entry) entry.position = position
    })
    ctx.effect(
      { op: 'stage.move', target: character.name, position },
      { duration: Number(ctx.args.duration) },
    )
    return ctx.done()
  },
})
