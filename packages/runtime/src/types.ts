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
  gallery: {
    cg: string[]
    music: { asset: string; title: string }[]
    /** Display titles keyed by `@end` name (D197). */
    endings?: Record<string, string>
  }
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
  /** Headless capture page (D206): see `startCapture`. */
  capture?: boolean
}
/** Capture-mode frames (D206); every call draws synchronously, `settle` waits for assets. */
export interface CaptureControl {
  /** Device insets in CSS pixels, as on the emulated device. */
  setInsets(insets: import('@hoshigraph/core').Insets): void
  /** Loads a save through the save/load path; draws at the prompt's `ready` tick. */
  show(
    save: import('@hoshigraph/core').SaveData,
    carried?: Pick<import('@hoshigraph/core').VmOptions, 'persistent' | 'read'>,
  ): void
  /** Step-replays a recording to the absolute `tick`, drawing every step. */
  replay(recording: import('@hoshigraph/core').Recording, tick: number): Promise<void>
  /** Waits for textures, fonts and images, redraws, and measures the UI slots. */
  settle(): Promise<import('@hoshigraph/core').CaptureReport>
}
/** Shell controls for the development overlay (D176–D179); only available with `dev: true`. */
export interface DevShell {
  /** The viewport the stage and UI currently use; a new object after every resize. */
  viewport(): import('@hoshigraph/core').Viewport
  /** Emulates device insets in CSS pixels (device presets); `null` returns to CSS env(). */
  setInsets(insets: import('@hoshigraph/core').Insets | null): void
  /** Bumped whenever the game's rendered state or the shell's screens change. */
  changes(): number
  /** Hands error display to an overlay (or back); the ending is a system slot either way (D197). */
  externalErrors(on: boolean): void
  /** Current compile and runtime diagnostics, for an overlay attaching after they were sent. */
  issues(): import('./debug').DebugIssues
  /** Clears a shell error so the game resumes; a halted VM stays halted. */
  dismissError(): void
  /** Starts a new game from the entry label. */
  newGame(): void
  /** Returns to the title screen, or starts a new game when there is none. */
  title(): void
}
export interface GameHandle {
  reload(bundle: GameBundle): ReloadReport
  diagnostics(list: BundleDiagnostic[]): void
  debug(): DebugSession
  dev(): DevShell
  /** Only with `capture: true`. */
  capture(): CaptureControl
  vm(): Vm
  destroy(): void
  setPreference(name: string, value: import('@hoshigraph/core').JsonValue): void
}
