/** Identity helpers for plugin and game authors; validation belongs to the loader. */
import type { CommandDefinition, GameConfig, PluginDefinition } from '@hoshigraph/core'

export type {
  CommandDefinition,
  FunctionDefinition,
  GameConfig,
  ModifierDefinition,
  MotionDefinition,
  PluginApi,
  PluginDefinition,
  TagDefinition,
  TransitionDefinition,
} from '@hoshigraph/core'

export function definePlugin<T extends PluginDefinition>(definition: T): T {
  return definition
}
export function defineCommand<T extends CommandDefinition>(definition: T): T {
  return definition
}
export function defineGame<T extends GameConfig>(config: T): T {
  return config
}
