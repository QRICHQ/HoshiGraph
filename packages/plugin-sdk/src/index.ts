/** Authoring helpers; definition validation belongs to the loader. */
import type {
  CommandDefinition,
  PluginApi as CorePluginApi,
  PluginDefinition as CorePluginDefinition,
  FunctionContext,
  GameConfig,
  ReadContext,
  ReadonlyJson,
  ReadonlyValue,
} from '@hoshigraph/core'
import type { ComponentType } from 'react'

export interface PluginApi extends Omit<CorePluginApi, 'ui'> {
  readonly ui: { slot<Props>(name: string, component: ComponentType<Props>): void }
}
export interface PluginDefinition extends Omit<CorePluginDefinition, 'setup'> {
  setup(api: PluginApi): void
}

export type {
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
export function defineCommand<T extends CommandDefinition>(definition: T): T {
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
  StageSurface,
  TransitionRef,
  UiSurface,
  ViewContext,
  ViewDefinition,
} from '@hoshigraph/core'
export type * from './slots'
export type * from './system-slots'
