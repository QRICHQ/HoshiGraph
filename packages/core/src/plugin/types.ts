import type {
  ArgSchema,
  CommandSchema,
  FunctionSchema,
  JsonValue,
  ModifierSchema,
  PluginSchemas,
  TagSchema,
} from '@hoshigraph/script'

import type { Random } from '../expr/random'
import type {
  AudioSurface,
  Motion,
  SettingDefinition,
  StageSurface,
  UiSurface,
  ViewDefinition,
} from '../render/types'
import type { CharacterTable, Input, JsonObject, Prompt, ReadonlyJson } from '../vm/state'
import type { CallValue, CharacterValue, CommandHandler, CommandItem, TextRun } from '../vm/values'

declare const outcomeBrand: unique symbol
export type Outcome = (
  | { kind: 'done'; value: JsonValue }
  | { kind: 'park'; data: JsonValue; wakeAfter?: number }
  | { kind: 'detach'; data: JsonValue; wakeAfter?: number }
  | { kind: 'body'; data: JsonValue }
  | { kind: 'item'; id: string; data: JsonValue }
) & { readonly [outcomeBrand]: true }
export type Signal =
  | { kind: 'input'; input: JsonObject }
  | { kind: 'timer' }
  | { kind: 'childDone' }
  | { kind: 'handled'; event: string; args: JsonValue[]; handler: string }
export type CancelReason = 'jump' | 'break' | 'resolve' | 'reset' | 'end' | 'event' | 'interrupt'
export interface ReadContext {
  readonly characters: ReadonlyJson<CharacterTable>
  isRead(id: string): boolean
  readonly vars: ReadonlyJson<JsonObject>
  readonly persistent: ReadonlyJson<JsonObject>
  readonly block: ReadonlyJson<JsonValue>
  readonly now: number
  readonly settings: ReadonlyJson<JsonObject>
  slice(name: string): ReadonlyJson<JsonValue>
}
export interface Update {
  (target: 'vars', recipe: (draft: JsonObject) => undefined | JsonObject): void
  (target: string, recipe: (draft: JsonValue) => undefined | JsonValue): void
}
export interface FunctionContext extends ReadContext {
  readonly random: Random
  update: Update
}
type ArgMap = Record<string, ArgSchema>
type ArgumentTypes = {
  text: TextRun[]
  string: string
  item: string
  color: string
  asset: string
  play: string
  screen: string
  label: string
  number: number
  duration: number
  bool: boolean
  character: CharacterValue
  attrs: string[]
  motion: CallValue
  transition: CallValue
  shape: CallValue
  expr: JsonValue
  any: JsonValue
}

type ArgValue<A extends ArgSchema> = A extends {
  type: 'enum'
  values: readonly (infer V extends string)[]
}
  ? V
  : A extends { type: 'list'; of: infer E extends ArgSchema }
    ? ArgValue<E>[]
    : A['type'] extends 'list'
      ? JsonValue[]
      : A['type'] extends keyof ArgumentTypes
        ? ArgumentTypes[A['type']]
        : A['type'] extends 'enum'
          ? string
          : JsonValue

type RequiredArg = { required: true } | { default: JsonValue }
export type ArgsOf<S extends ArgMap> = string extends keyof S
  ? ReadonlyJson<JsonObject>
  : {
      readonly [K in keyof S as S[K] extends RequiredArg ? K : never]: ReadonlyJson<ArgValue<S[K]>>
    } & {
      readonly [K in keyof S as S[K] extends RequiredArg ? never : K]?: ReadonlyJson<ArgValue<S[K]>>
    }

interface ReadCommand<A> extends ReadContext {
  readonly node: { readonly id: string; readonly op: string }
  readonly args: A
  readonly items: ReadonlyJson<CommandItem[]>
  readonly handlers: ReadonlyJson<CommandHandler[]>
  emit(name: string, ...args: JsonValue[]): void
}
interface MountedCommand<A> extends ReadCommand<A> {
  readonly ui: UiSurface
  readonly stage: StageSurface
  readonly audio: AudioSurface
  dispatch(input: Input): void
}
interface RunningCommand<A> extends ReadCommand<A>, FunctionContext {
  diagnostic(message: string): void
  effect(spec: JsonValue, options: { duration: number }): void
  done(value?: JsonValue): Outcome
  park(data: JsonValue, options?: { wakeAfter?: number }): Outcome
  detach(data: JsonValue, options?: { wakeAfter?: number }): Outcome
  enterBody(data?: JsonValue): Outcome
  enterItem(id: string, data?: JsonValue): Outcome
}
export type CommandReadContext<S extends ArgMap = ArgMap> = ReadCommand<ArgsOf<S>>
export type MountContext<S extends ArgMap = ArgMap> = MountedCommand<ArgsOf<S>>
export type CommandContext<S extends ArgMap = ArgMap> = RunningCommand<ArgsOf<S>>
export interface CommandLifecycle<S extends ArgMap = ArgMap> {
  prompt?(ctx: CommandReadContext<S>, data: JsonValue): Prompt | null | undefined
  run?(ctx: CommandContext<S>): Outcome | undefined
  wake?(ctx: CommandContext<S>, data: JsonValue, signal: Signal): Outcome | undefined
  cancel?(ctx: CommandContext<S>, data: JsonValue, reason: CancelReason): void
  mount?(ctx: MountContext<S>, data: JsonValue): void
  unmount?(ctx: MountContext<S>, data: JsonValue): void
}
export type CommandDefinition<S extends ArgMap = ArgMap> = Omit<CommandSchema, 'args'> & {
  args?: S
} & CommandLifecycle<S>
export type ModifierDefinition = ModifierSchema
export type TagDefinition = TagSchema
export type MotionDefinition = Motion | Readonly<Record<string, never>>
export type TransitionDefinition = Readonly<Record<string, unknown>>
export interface FunctionDefinition extends FunctionSchema {
  call: (ctx: FunctionContext, ...args: JsonValue[]) => unknown
}
export interface SliceDefinition {
  initial: JsonValue
}
export interface PluginApi {
  readonly ui: { slot(name: string, component: unknown): void }
  view(def: ViewDefinition): void
  setting(name: string, def: SettingDefinition): void
  slice(name: string, def: SliceDefinition): void
  provide(name: string, service: object): void
  use<T extends object>(name: string): T
  useOptional<T extends object>(name: string): T | undefined
  command<const S extends ArgMap>(name: string, def: CommandDefinition<S>): void
  modifier(name: string, def: ModifierDefinition): void
  tag(name: string, def: TagDefinition): void
  motion(name: string, def: MotionDefinition): void
  transition(name: string, def: TransitionDefinition): void
  fn(name: string, def: FunctionDefinition): void
}
export interface PluginDefinition {
  id: string
  setup(api: PluginApi): void
}
export interface PluginMeta {
  version: string
  dependsOn?: readonly string[]
  optionalDependsOn?: readonly string[]
  provides?: readonly string[]
}
export type RegistryKind =
  | 'slot'
  | 'view'
  | 'setting'
  | 'command'
  | 'modifier'
  | 'tag'
  | 'motion'
  | 'transition'
  | 'fn'
  | 'slice'
  | 'provide'
export type DefinitionProblem =
  | { kind: 'async-setup' }
  | { kind: 'setup-threw'; message: string }
  | { kind: 'duplicate'; registry: RegistryKind; name: string }
  | { kind: 'duplicate-plugin' }
  | { kind: 'invalid'; registry: RegistryKind; name: string; reason: string }
export interface ServiceIssue {
  kind: 'undeclared-provide' | 'duplicate-provider' | 'not-provided' | 'missing' | 'undeclared-use'
  service: string
  provider?: string
}
export type Registration =
  | { ok: true; schemas: PluginSchemas; issues: ServiceIssue[] }
  | { ok: false; problem: DefinitionProblem }
export interface PluginRuntime {
  readonly slots: Readonly<Record<string, { component: unknown; owner: string }>>
  readonly views: Readonly<Record<string, ViewDefinition>>
  readonly settings: Readonly<Record<string, SettingDefinition & { owner: string }>>
  readonly motions: Readonly<Record<string, Motion & { owner: string }>>
  readonly commands: Readonly<Record<string, CommandDefinition>>
  readonly functions: Readonly<Record<string, FunctionDefinition>>
  readonly slices: Readonly<Record<string, { initial: JsonValue; owner: string }>>
  readonly plugins: Readonly<Record<string, string>>
}
export interface PluginHost {
  register(definition: PluginDefinition, meta: PluginMeta): Registration
  runtime(): PluginRuntime
}
export function isPluginDefinition(value: unknown): value is PluginDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'setup' in value &&
    typeof value.setup === 'function'
  )
}
