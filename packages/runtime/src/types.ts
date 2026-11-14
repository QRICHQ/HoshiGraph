import type {
  CharacterDefinition,
  PluginDefinition,
  PluginMeta,
  Vm,
  VmOptions,
} from '@hoshigraph/core'
import type { SlotComponents } from '@hoshigraph/ui-kit'
import type { GameStorage } from './storage'

/** Serializable game data plus browser plugin definitions in dependency order. */
export interface GameBundle {
  program: VmOptions['program']
  entry: string
  characters: NonNullable<VmOptions['characters']>
  definitions: Record<string, CharacterDefinition>
  data: NonNullable<VmOptions['data']>
  content: NonNullable<VmOptions['content']>
  game?: VmOptions['game']
  plugins: { definition: PluginDefinition; meta: PluginMeta }[]
  assets: Record<string, string>
  /** Kept as a browser import rather than serialized with the JSON data. */
  migrate?: VmOptions['migrate']
}
export interface StartGameOptions {
  element: HTMLElement
  game: GameBundle
  storage?: GameStorage
  slots?: SlotComponents
  dev?: boolean
}
export interface GameHandle {
  vm(): Vm
  destroy(): void
  setPreference(name: string, value: import('@hoshigraph/core').JsonValue): void
}
