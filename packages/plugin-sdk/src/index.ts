/** Identity helpers for plugin and game authors; validation belongs to the loader. */
import type { CommandDefinition, GameConfig, PluginDefinition } from '@hoshigraph/core'

export type {
  CancelReason,
  CharacterTable,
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
  PluginApi,
  PluginDefinition,
  PluginMeta,
  Prompt,
  ReadContext,
  ReadonlyJson,
  ReadonlyValue,
  Signal,
  SliceDefinition,
  TagDefinition,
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
