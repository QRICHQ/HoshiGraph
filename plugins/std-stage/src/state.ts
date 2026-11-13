import type { CommandContext, JsonValue, ReadonlyValue } from '@hoshigraph/plugin-sdk'

type CharacterRef = { name: string; attrs: readonly string[] }

export function characterRef(value: ReadonlyValue | undefined): CharacterRef {
  return value as CharacterRef
}

export type StageState = {
  background: string | null
  shown: { character: string; position: string; layer: string }[]
  appearance: Record<string, Record<string, string>>
  camera: { zoom: number; target: string | null }
  tint: string | null
  weather: string | null
}
export const initial: StageState = {
  background: null,
  shown: [],
  appearance: {},
  camera: { zoom: 1, target: null },
  tint: null,
  weather: null,
}
export function update(ctx: CommandContext, recipe: (draft: StageState) => void): void {
  ctx.update('stage', (draft) => {
    recipe(draft as StageState)
  })
}
export function setAppearance(
  ctx: CommandContext,
  character: string,
  attrs: readonly string[],
): void {
  const groups = Object.hasOwn(ctx.characters, character)
    ? (ctx.characters[character]?.groups ?? {})
    : {}
  const changes: [string, string][] = []
  for (const attr of attrs) {
    const group = Object.keys(groups).find((key) => groups[key]?.includes(attr))
    if (group === undefined)
      ctx.diagnostic(`Unknown attribute '${attr}' for character '${character}'`)
    else changes.push([group, attr])
  }
  if (!changes.length) return
  update(ctx, (draft) => {
    // Object construction preserves identifiers such as __proto__ as own keys.
    const previous = Object.hasOwn(draft.appearance, character) ? draft.appearance[character] : {}
    draft.appearance = {
      ...draft.appearance,
      [character]: { ...previous, ...Object.fromEntries(changes) },
    }
  })
}
export function motion(
  ctx: CommandContext,
  character: string,
  name: string,
  args: readonly ReadonlyValue[],
): void {
  ctx.effect(
    { op: 'stage.motion', target: character, motion: name, args: args as JsonValue[] },
    { duration: 0 },
  )
}
export function transition(ctx: CommandContext, op: string, target: string): void {
  const value = ctx.args.transition as { call: string; args: number[] } | undefined
  ctx.effect({ op, target, transition: value ?? null }, { duration: value?.args[0] ?? 0 })
}

export type StageService = {
  setAppearance: typeof setAppearance
  motion: typeof motion
}
