/** Authoring helpers; definition validation belongs to the loader. */
import type {
  CommandDefinition,
  PluginApi as CorePluginApi,
  PluginDefinition as CorePluginDefinition,
  FunctionContext,
  FunctionDefinition,
  GameConfig,
  Random,
  ReadContext,
  ReadonlyJson,
  ReadonlyValue,
} from '@hoshigraph/core'
import type { ArgSchema, JsonValue } from '@hoshigraph/script'
import type { ComponentType } from 'react'

export interface PluginApi extends Omit<CorePluginApi, 'ui'> {
  readonly ui: { slot<Props>(name: string, component: ComponentType<Props>): void }
}
export interface PluginDefinition extends Omit<CorePluginDefinition, 'setup'> {
  setup(api: PluginApi): void
}

export type {
  ArgsOf,
  CallValue,
  CancelReason,
  CharacterTable,
  CharacterValue,
  CommandContext,
  CommandDefinition,
  CommandLifecycle,
  FunctionContext,
  FunctionDefinition,
  GameConfig,
  Input,
  JsonObject,
  ModifierDefinition,
  MotionDefinition,
  MountContext,
  Outcome,
  PluginMeta,
  Prompt,
  Random,
  ReadContext,
  ReadonlyJson,
  ReadonlyValue,
  Signal,
  SliceDefinition,
  TagDefinition,
  TextRun,
  TransitionDefinition,
  Update,
} from '@hoshigraph/core'
export type { JsonValue } from '@hoshigraph/script'

export function definePlugin<T extends PluginDefinition>(definition: T): T {
  return definition
}
export function defineCommand<
  const S extends Record<string, ArgSchema>,
  T extends CommandDefinition<S>,
>(definition: T & CommandDefinition<S>): NoInfer<T> {
  return definition
}
export function defineGame<T extends GameConfig>(config: T): T {
  return config
}

/** Extract evaluated text, retaining line breaks and only the base text of ruby. */
export function plainText(text: ReadonlyValue | undefined): string {
  if (!Array.isArray(text)) return ''
  let result = ''
  for (const run of text) {
    if (!run || typeof run !== 'object' || Array.isArray(run)) continue
    if (typeof run.text === 'string') result += run.text
    else if (run.tag === 'br') result += '\n'
  }
  return result
}

/** Add slice types without changing context access or ownership checks. */
export function sliceOf<T>(name: string): {
  read(ctx: Pick<ReadContext, 'slice'>): ReadonlyJson<T>
  update(ctx: Pick<FunctionContext, 'update'>, recipe: (draft: T) => void): void
} {
  return {
    read: (ctx) => ctx.slice(name) as ReadonlyJson<T>,
    update(ctx, recipe) {
      ctx.update(name, (draft) => {
        recipe(draft as T)
      })
    },
  }
}

export type {
  AssetRef,
  AudioChannelState,
  AudioIntent,
  AudioScene,
  AudioSurface,
  CharacterDefinition,
  CommandReadContext,
  EffectSurface,
  Motion,
  MotionSample,
  MountedSlot,
  MountView,
  RenderFrame,
  SettingDefinition,
  StageIntent,
  StageNode,
  StageScreen,
  StageSurface,
  TransitionRef,
  UiSurface,
  ViewContext,
  ViewDefinition,
} from '@hoshigraph/core'

// Project code and the loader can resolve different copies of the SDK.
const marker = Symbol.for('hoshigraph.random')
type Generator<Args extends unknown[], Result extends JsonValue> = (
  rng: Random,
  ...args: Args
) => Result

export function random<A extends unknown[], R extends JsonValue>(
  fn: Generator<A, R>,
): Generator<A, R>
export function random<A extends unknown[], R extends JsonValue>(
  name: string,
  fn: Generator<A, R>,
): Generator<A, R>
export function random<A extends unknown[], R extends JsonValue>(
  nameOrFn: string | Generator<A, R>,
  fn?: Generator<A, R>,
): Generator<A, R> {
  const generator = typeof nameOrFn === 'function' ? nameOrFn : fn
  if (!generator) throw new TypeError('random requires a generator function')
  // Binding preserves the callback arity and gives each export an independent marker.
  return Object.assign(generator.bind(undefined), {
    [marker]: typeof nameOrFn === 'string' ? nameOrFn : null,
  })
}

/** Host-only registration for the project loader and browser bundle. Game code uses random(). */
export function logicFunctions(
  exports: Record<string, unknown>,
  file: string,
): Record<string, FunctionDefinition> {
  return Object.fromEntries(
    Object.entries(exports).map(([name, fn]): [string, FunctionDefinition] => {
      if (typeof fn !== 'function')
        throw new TypeError(`Logic export must be a function: ${file}: ${name}`)
      if (!Object.hasOwn(fn, marker))
        return [name, { minArgs: fn.length, effect: 'read', call: (_ctx, ...args) => fn(...args) }]
      const stream = `logic.${Reflect.get(fn, marker) ?? name}`
      return [
        name,
        {
          minArgs: fn.length - 1,
          effect: 'random',
          call: (ctx, ...args) => fn(ctx.random.stream(stream), ...args),
        },
      ]
    }),
  )
}
export type * from './slots'
export type * from './system-slots'
