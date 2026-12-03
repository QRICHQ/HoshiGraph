/** std-stage rendering: project the `stage` slice to nodes and map effects to intents. */
import type {
  CallValue,
  CharacterDefinition,
  JsonValue,
  ReadonlyJson,
  ReadonlyValue,
  StageNode,
  TransitionRef,
  ViewContext,
  ViewDefinition,
} from '@hoshigraph/plugin-sdk'
import { type StageState, stage } from './state'

/** Named positions inside the 1920×1080 safe area. */
const POSITIONS: Record<string, number> = { left: 480, center: 960, right: 1440 }
const Z = { background: -10, bg: -1, main: 0, fg: 0 }

export function characterKey(character: string): string {
  return `char:${character}`
}

export const view: ViewDefinition = {
  stage(v) {
    const state = stage.read(v) as ReadonlyJson<StageState>
    const nodes: StageNode[] = []
    if (state.background !== null)
      nodes.push({
        key: 'bg',
        src: state.background,
        x: 960,
        y: 540,
        anchor: { x: 0.5, y: 0.5 },
        fit: 'cover',
        z: Z.background,
        hint: { label: state.background },
      })
    for (const entry of state.shown) nodes.push(characterNode(v, state, entry))
    return nodes
  },
  screen(v) {
    const state = stage.read(v) as ReadonlyJson<StageState>
    const target = state.camera.target
    // A camera aimed at a character who is not on stage frames the center instead.
    const focus =
      target !== null && state.shown.some((entry) => entry.character === target)
        ? characterKey(target)
        : null
    return {
      camera: { zoom: state.camera.zoom, focus },
      ...(state.tint === null ? {} : { tint: state.tint }),
      ...(state.weather === 'rain' || state.weather === 'snow' ? { weather: state.weather } : {}),
    }
  },
  effect(spec, fx) {
    if (!isRecord(spec)) return
    const target = typeof spec.target === 'string' ? spec.target : ''
    switch (spec.op) {
      case 'stage.scene': {
        const transition = transitionRef(spec.transition)
        if (transition) fx.stage.transition('*', transition)
        return
      }
      case 'stage.show':
      case 'stage.hide': {
        const transition = transitionRef(spec.transition)
        if (transition) fx.stage.transition(characterKey(target), transition)
        return
      }
      case 'stage.move':
        fx.stage.move(characterKey(target), fx.duration)
        return
      case 'stage.motion':
        fx.stage.motion(
          characterKey(target),
          String(spec.motion),
          Array.isArray(spec.args) ? (spec.args as JsonValue[]) : [],
        )
        return
      case 'stage.shake':
        if (target === 'screen') fx.stage.screen('shake', { strong: spec.strong === true })
        else fx.stage.motion(characterKey(target), 'shake', spec.strong === true ? ['strong'] : [])
        return
      case 'stage.flash':
        fx.stage.screen('flash', { color: String(spec.color), duration: fx.duration })
        return
      // The new value comes from `screen`; the intent only says how long the change takes.
      case 'stage.camera':
        fx.stage.screen('camera')
        return
      case 'stage.tint':
        fx.stage.screen('tint')
        return
      case 'stage.weather':
        fx.stage.screen('weather')
        return
    }
  },
}

function characterNode(
  v: ViewContext,
  state: ReadonlyJson<StageState>,
  entry: ReadonlyJson<StageState['shown'][number]>,
): StageNode {
  const id = entry.character
  const definition = Object.hasOwn(v.definitions.characters, id)
    ? v.definitions.characters[id]
    : undefined
  const appearance = Object.hasOwn(state.appearance, id) ? (state.appearance[id] ?? {}) : {}
  const groups = Object.hasOwn(v.characters, id) ? (v.characters[id]?.groups ?? {}) : {}
  // A group with several attributes is a mutually exclusive choice and defaults to its first one.
  // A single-attribute group (e.g. `extra: [wet]`) is an overlay that is off by default.
  const attrs = Object.entries(groups).map(([group, values]) => [
    group,
    appearance[group] ?? (values.length > 1 ? values[0] : undefined),
  ]) as [string, string | undefined][]
  const name =
    definition?.name ?? (Object.hasOwn(v.characters, id) ? v.characters[id]?.name : undefined) ?? id
  return {
    key: characterKey(id),
    src: spriteSources(definition, id, attrs),
    x: POSITIONS[entry.position] ?? 960,
    y: 1080,
    layer: entry.layer === 'fg' ? 'fg' : 'stage',
    z: entry.layer === 'bg' ? Z.bg : Z.main,
    hint: {
      label: [name, attrs.flatMap(([, a]) => (a ? [a] : [])).join('/')].filter(Boolean).join(' · '),
      ...(definition?.color ? { color: definition.color } : {}),
    },
    motions: motionAliases(definition),
  }
}

/** Layered sprite assets: optional `<root>/base` plus `<root>/<group>/<attr>` in group order. */
function spriteSources(
  definition: ReadonlyJson<CharacterDefinition> | undefined,
  id: string,
  attrs: [string, string | undefined][],
): string[] {
  const sprite = definition?.sprite
  const root = sprite?.root ?? `sprites/${id}`
  if (sprite?.type === 'single') {
    const parts = attrs.flatMap(([, a]) => (a ? [a] : []))
    return [parts.length ? `${root}/${parts.join('_')}` : root]
  }
  return [`${root}/base`, ...attrs.flatMap(([group, a]) => (a ? [`${root}/${group}/${a}`] : []))]
}

/** `peek: preset:peek_from_side`, `fidget: preset:sway(small)` → registered motion + args. */
function motionAliases(
  definition: ReadonlyJson<CharacterDefinition> | undefined,
): Record<string, { name: string; args: JsonValue[] }> {
  const result: Record<string, { name: string; args: JsonValue[] }> = {}
  for (const [alias, value] of Object.entries(definition?.motions ?? {})) {
    const match = /^preset:([A-Za-z_][\w]*)(?:\((.*)\))?$/.exec(value)
    if (!match?.[1]) continue
    const args = (match[2] ?? '')
      .split(',')
      .map((arg) => arg.trim())
      .filter(Boolean)
      .map((arg): JsonValue => (Number.isFinite(Number(arg)) ? Number(arg) : arg))
    result[alias] = { name: match[1], args }
  }
  return result
}

function transitionRef(value: unknown): TransitionRef | null {
  const call = value as CallValue | null | undefined
  if (!call || typeof call.call !== 'string') return null
  const [duration, ...args] = call.args
  return { name: call.call, duration: typeof duration === 'number' ? duration : 0, args }
}

function isRecord(value: unknown): value is { readonly [key: string]: ReadonlyValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
