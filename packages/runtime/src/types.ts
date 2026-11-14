import type {
  CharacterDefinition,
  GameConfig,
  PluginDefinition,
  PluginMeta,
  Vm,
  VmOptions,
} from '@hoshigraph/core'
import type { SlotComponents } from '@hoshigraph/ui-kit'
import type { DebugSession } from './debug'
import type { GameStorage } from './storage'

export interface BundleDiagnostic {
  code: string
  severity: string
  message: string
  file?: string
  line?: number
  col?: number
}
export type ReloadReport = Omit<import('@hoshigraph/core').ReloadReport, 'load'> & {
  load: import('@hoshigraph/core').LoadReport | null
  assets: string[]
}

/** Serializable game data plus browser plugin definitions in dependency order. */
export interface GameBundle {
  /** Game title from `hoshi.config.ts`, shown on the title screen. */
  title?: string
  screens: {
    splash: { src: string; duration: number; skippable: boolean }[] | false
    title: NonNullable<NonNullable<GameConfig['screens']>['title']>
  }
  gallery: { cg: string[]; music: { asset: string; title: string }[] }
  endings: string[]
  program: VmOptions['program']
  entry: string
  characters: NonNullable<VmOptions['characters']>
  definitions: Record<string, CharacterDefinition>
  data: NonNullable<VmOptions['data']>
  content: NonNullable<VmOptions['content']>
  game?: VmOptions['game']
  plugins: { definition: PluginDefinition; meta: PluginMeta }[]
  assets: Record<string, string>
  /** Content hashes distinguish edits to an existing logical asset name. */
  assetHashes?: Record<string, string>
  sourceLines?: Record<string, number[]>
  /** Kept as a browser import rather than serialized with the JSON data. */
  functions?: VmOptions['functions']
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
  reload(bundle: GameBundle): ReloadReport
  diagnostics(list: BundleDiagnostic[]): void
  debug(): DebugSession
  vm(): Vm
  destroy(): void
  setPreference(name: string, value: import('@hoshigraph/core').JsonValue): void
}
