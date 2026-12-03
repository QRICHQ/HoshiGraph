/**
 * Render contract between plugins, the runtime, and the render packages.
 * Pure types: core never touches the DOM, Pixi, or React.
 */
import type { JsonValue } from '@hoshigraph/script'
import type { ReadContext } from '../plugin/types'
import type { JsonObject, ReadonlyJson } from '../vm/state'

/** Logical asset name: a path relative to `assets/` without extension, or a reserved color. */
export type AssetRef = string

/** Render-only character fields from `characters/*.yaml`; never part of VM state or content ids. */
export interface CharacterDefinition {
  name?: string
  color?: string
  side_image?: AssetRef
  sprite?: {
    type: string
    root?: AssetRef
    groups?: Record<string, string[]>
  }
  /** Character-local motion aliases, e.g. `peek: preset:peek_from_side`. */
  motions?: Record<string, string>
  idle?: string[]
}

export interface ViewContext extends ReadContext {
  readonly definitions: { readonly characters: ReadonlyJson<Record<string, CharacterDefinition>> }
}

/** Declarative stage node; the stage qualifies keys as `<plugin>/<key>` when merging plugins. */
export interface StageNode {
  key: string
  /** Canvas layer; defaults to `stage`. */
  layer?: 'stage' | 'fg'
  /** Stacking order within the layer; ties keep projection order. */
  z?: number
  /** One asset, or a layered stack from bottom to top. */
  src: AssetRef | readonly AssetRef[]
  /** Anchor position in design pixels. */
  x: number
  y: number
  /** Normalized anchor; defaults to `{ x: 0.5, y: 1 }` (bottom center). */
  anchor?: { x: number; y: number }
  scale?: number
  alpha?: number
  /** `cover` fills the visible area (backgrounds); `none` keeps natural size. */
  fit?: 'cover' | 'none'
  /** Placeholder label and tint used when an asset is missing. */
  hint?: { label?: string; color?: string }
  /**
   * Node-local motion names: a motion intent named here plays the mapped registered
   * motion with these leading arguments, e.g. a character's `peek: preset:peek_from_side`.
   */
  motions?: Record<string, { name: string; args: JsonValue[] }>
}

export interface AudioChannelState {
  asset: AssetRef
  loop: boolean
}
/** Persistent channels by name, e.g. `{ music, ambient }`. */
export type AudioScene = Record<string, AudioChannelState | null>

export interface TransitionRef {
  name: string
  /** Logical milliseconds. */
  duration: number
  args?: readonly JsonValue[]
}

/** Render-only commands collected from effect handlers, mount surfaces, and inline runs. */
export type StageIntent =
  | { kind: 'transition'; key: string; transition: TransitionRef; at: number }
  | { kind: 'move'; key: string; duration: number; at: number }
  | { kind: 'motion'; key: string; name: string; args: readonly JsonValue[]; at: number }
  | { kind: 'screen'; name: string; args: JsonObject; duration: number; at: number }
export type AudioIntent =
  | { kind: 'play'; channel: string; asset: AssetRef; at: number }
  | { kind: 'stop'; channel: string; fade: number; at: number }
  /** Fade parameters for the next persistent-channel change in this batch. */
  | { kind: 'fade'; channel: string; fadeIn: number; fadeOut: number; at: number }

/**
 * Passed to `view.effect`; every call records an intent at the effect's tick.
 * Keys without `/` are local to the calling plugin; `plugin/key` addresses another plugin's node.
 */
export interface EffectSurface {
  readonly at: number
  readonly duration: number
  readonly stage: {
    transition(key: string, transition: TransitionRef): void
    move(key: string, duration: number): void
    motion(key: string, name: string, args?: readonly JsonValue[]): void
    screen(name: string, args?: JsonObject): void
  }
  readonly audio: {
    play(channel: 'sfx' | 'voice', asset: AssetRef): void
    stop(channel: string, fade?: number): void
    fade(channel: string, fadeIn: number, fadeOut: number): void
  }
}

/**
 * Whole-stage state: camera, color tint and weather. Each field is taken from the first plugin
 * that projects it. Changes animate over the duration of a matching `screen` intent
 * (`camera`, `tint`, `weather`) in the same frame, and apply at once otherwise.
 */
export interface StageScreen {
  /** `zoom` below 1 is treated as 1; `focus` is a node key (local or `plugin/key`). */
  camera?: { zoom: number; focus?: string | null }
  /** A preset (`sepia`, `mono`, `night`, `dusk`) or a color multiplied over the stage. */
  tint?: string
  weather?: 'rain' | 'snow'
}

/** Stage, audio and UI projections depend on state excluding the clock; they must not read `now`. */
export interface ViewDefinition {
  stage?(view: ViewContext): StageNode[]
  screen?(view: ViewContext): StageScreen
  audio?(view: ViewContext): AudioScene
  /** Each key names a slot. Omit it or return null for its props to hide it. */
  ui?(view: ViewContext): Record<string, unknown>
  /** Receives only effects whose `spec.op` starts with `<plugin id>.`. */
  effect?(spec: ReadonlyJson<JsonValue>, fx: EffectSurface): void
}

/** Mount-time surfaces; valid while the instance stays mounted, released on unmount. */
export interface UiSurface {
  /** A projector returning `null` hides the slot until a later commit returns props again. */
  mount(slot: string, props: (ctx: MountView) => unknown): void
}
export interface StageSurface {
  /** Same key rules as `EffectSurface`. */
  motion(key: string, name: string, args?: readonly JsonValue[]): void
}
export interface AudioSurface {
  play(channel: 'sfx' | 'voice', asset: AssetRef): void
  stop(channel: string): void
}

/**
 * Read-only props projection context. Projectors depend on state excluding the clock and must
 * not read `now`; components animate from timestamps in props using the engine clock.
 */
export interface MountView extends ReadContext {
  readonly node: { readonly id: string; readonly op: string }
  readonly args: ReadonlyJson<JsonObject>
  readonly items: ReadonlyJson<import('../vm/values').CommandItem[]>
  readonly handlers: ReadonlyJson<import('../vm/values').CommandHandler[]>
  readonly parked: ReadonlyJson<JsonValue>
  /** Render-only definitions, as in `ViewContext` (e.g. the nameplate color). */
  readonly definitions: ViewContext['definitions']
}

export interface Motion {
  params?: Record<string, { type: 'number' | 'string' | 'bool'; default?: JsonValue }>
  /** One-shot duration in ms, or the period of a looping motion. */
  duration: number
  loop?: boolean
  /** Pure sampler; `t` is progress in [0, 1] (phase for loops); `t = 1` must be defined. */
  sample(t: number, params: Readonly<Record<string, JsonValue>>, rng: () => number): MotionSample
}
export interface MotionSample {
  x?: number
  y?: number
  rotate?: number
  scale?: number
  alpha?: number
}

export interface SettingDefinition {
  type: 'number' | 'bool' | 'enum'
  default: JsonValue
  min?: number
  max?: number
  step?: number
  values?: string[]
  /** Enum-only display labels; keys must be a subset of values. */
  valueLabels?: Record<string, string>
  label: string
  group?: string
  /** Logic settings enter `VmOptions.settings` and are recorded. */
  logic?: boolean
}

export interface MountedSlot {
  instance: string
  slot: string
  props: unknown
}

/** One frame handed from the runtime to the renderers. */
export interface RenderFrame {
  /** Current logical tick (1 tick = 1 ms). */
  now: number
  /** `restore` applies targets directly and cuts running transitions. */
  mode: 'live' | 'restore'
  /** Bumped when VM identity or its non-clock revision changes. */
  revision: number
  /** Node and intent keys are qualified as `<plugin>/<key>`. */
  stage: { nodes: readonly StageNode[]; screen: StageScreen; intents: readonly StageIntent[] }
  audio: { channels: AudioScene; intents: readonly AudioIntent[] }
  ui: readonly MountedSlot[]
}
