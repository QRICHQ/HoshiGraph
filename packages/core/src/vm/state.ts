import type { IRProgram, JsonValue, SrcRef } from '@hoshigraph/script'
import type { RuntimeCode } from '../diagnostics'
import type { RandomState } from '../expr/random'
import type { CommandDefinition, FunctionDefinition } from '../plugin/types'
import type { AudioSurface, StageSurface, UiSurface } from '../render/types'
import { reconcilePersistent } from './reconcile'
import type { ContentId, GameId, SaveData } from './save'

export type Input = { kind: string; [k: string]: JsonValue }
export interface Prompt {
  kind: string
  show?: JsonValue
  options?: { label: JsonValue; input: Input }[]
  default?: Input
  /** Engine tick from which default advances instead of completing. */
  ready?: number
}
export interface PromptSite {
  fiber: string
  instance: string
  label: string
  node: { id: string; op: string }
  prompt: Prompt | null
}
export interface Waiting {
  fiber: string
  label: string
  node: { id: string; op: string; src: SrcRef } | null
  wait: string | null
}
export type VmOperation =
  | { op: 'input'; tick: number; input: Input }
  | { op: 'advance'; tick: number; to: number }
  | { op: 'rollback'; tick: number; steps?: number }
  | { op: 'rollforward'; tick: number }
export type JsonObject = Record<string, JsonValue>
export type ReadonlyValue =
  | null
  | boolean
  | number
  | string
  | readonly ReadonlyValue[]
  | { readonly [key: string]: ReadonlyValue }
export type ReadonlyJson<T> = JsonValue extends T
  ? ReadonlyValue
  : T extends object
    ? { readonly [K in keyof T]: ReadonlyJson<T[K]> }
    : T
export type Slot = { body: true } | { item: string } | { branch: string } | { handler: string }
export type Wait =
  | { kind: 'park'; data: JsonValue }
  | { kind: 'child'; slot: Slot; data?: JsonValue; event?: BlockEvent }
  | { kind: 'call' }
  | { kind: 'delay' }
export interface Activation {
  node: string
  sig: string
  instance?: string
  args?: JsonObject
  loop?: { items: JsonValue[]; index: number }
  effectsUntil?: number
  wait?: Wait
}
export interface Frame {
  label: string
  locals: JsonObject
  path: Activation[]
}
export interface Fiber {
  id: string
  kind: 'main' | 'handler' | 'background'
  epoch: number
  frames: Frame[]
  effectsUntil: number
  handler?: { target: string; id: string; event: BlockEvent }
}
export interface Timer {
  id: string
  fiber: string
  instance?: string
  at: number
}
export interface BlockEvent {
  target: string
  name: string
  args: JsonValue[]
}
export type QueuedEvent =
  | { tick: number; seq: number; input: JsonObject }
  | { tick: number; seq: number; event: BlockEvent }
export interface GameState {
  vars: JsonObject
  rng: RandomState
  clock: { tick: number }
  epoch: number
  seq: number
  fibers: Fiber[]
  foreground: string[]
  timers: Timer[]
  queue: QueuedEvent[]
  ended?: { ending: string | null }
  blocks: Record<string, { state?: JsonValue; once?: true; when?: boolean }>
  slices: JsonObject
  plays: JsonObject
}
export interface PersistentState {
  vars: JsonObject
  plays: JsonObject
}
export interface VmSnapshot {
  state: GameState
  persistent: PersistentState
}
export interface RuntimeDiagnostic {
  code: RuntimeCode
  message: string
  params: object
  fiber: string
  label: string
  node: string
  src: SrcRef
}
export interface EffectRecord {
  spec: JsonValue
  duration: number
  at: number
  fiber: string
  instance: string
}
export interface VmLogEntry {
  kind:
    | 'plugin-diagnostic'
    | 'unmount-failed'
    | 'dropped-input'
    | 'dropped-timer'
    | 'stale-context'
    | 'dropped-event'
    | 'unhandled-event'
  tick: number
  message?: string
  id?: string
}
export type CharacterTable = Record<string, { name?: string; groups: Record<string, string[]> }>
export interface VmOptions {
  characters?: CharacterTable
  program: IRProgram
  commands: Record<string, CommandDefinition>
  functions?: Record<string, FunctionDefinition>
  data?: JsonObject
  settings?: JsonObject
  slices?: Record<string, { initial: JsonValue; owner?: string }>
  entry: string
  seed: number
  game?: GameId
  content?: ContentId
  /** Development restores retain removed @state variables until a fresh start. */
  keepDeletedVars?: boolean
  /** Load restores parked instances but leaves runnable commands for the next advance. */
  deferExecution?: boolean
  migrate?: (save: SaveData, fromVersion: string) => SaveData
  read?: readonly string[]
  rollback?: number
  persistent?: { vars?: JsonObject; plays?: JsonObject }
  dev?: boolean
  stepLimit?: number
  host?: {
    /** The live tick reader also timestamps calls made before the first render frame. */
    surfaces?(
      site: { instance: string; node: { id: string; op: string } },
      now: () => number,
    ): { ui: UiSurface; stage: StageSurface; audio: AudioSurface }
    release?(instance: string): void
    effect?(e: EffectRecord): void
    log?(e: VmLogEntry): void
    operation?(op: VmOperation): void
  }
}
/** Copy external JSON without changing its object prototypes or invoking JSON hooks. */
export function copy<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(copy) as T
  return Object.create(
    Object.getPrototypeOf(value),
    Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        { value: copy(v), enumerable: true, writable: true, configurable: true },
      ]),
    ),
  ) as T
}
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}
export function initial(options: VmOptions): VmSnapshot {
  return copy({
    state: {
      vars: options.program.state,
      rng: { seed: options.seed, counter: 0 },
      clock: { tick: 0 },
      epoch: 0,
      seq: 0,
      fibers: [],
      foreground: [],
      timers: [],
      queue: [],
      blocks: {},
      slices: Object.fromEntries(
        Object.entries(options.slices ?? {}).map(([key, v]) => [key, v.initial]),
      ),
      plays: {},
    },
    persistent: reconcilePersistent(options).value,
  })
}
