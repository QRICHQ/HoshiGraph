/**
 * Props contracts of the system slots (05 §6.1, D169–D171, D173). The shell produces them;
 * ui-kit's defaults and `api.ui.slot` replacements consume them. System screens run on the
 * real clock while the game clock is paused, and their own state (page, focus) is never saved.
 */

export interface SplashItem {
  /** Resolved URL, or `null` when the asset is missing (the default shows `name`). */
  url: string | null
  name: string
  kind: 'image' | 'video'
  /** Real milliseconds; a video ends at its own end unless this is shorter. */
  duration: number
  skippable: boolean
}
export interface SplashProps {
  items: SplashItem[]
  /** Called once when the last item has finished or been skipped. */
  finish(): void
}

export interface TitleProps {
  /** Game title from `hoshi.config.ts`, or `null`. */
  title: string | null
  start(): void
  /** `null` when there is no save to continue from. */
  continue: (() => void) | null
  load(): void
  settings(): void
  /** `null` when the game declares no gallery content. */
  gallery: (() => void) | null
}

export interface MenuProps {
  save(): void
  load(): void
  settings(): void
  /** Return to title; the shell asks for confirmation first. */
  title(): void
  close(): void
}

export interface SaveSlotInfo {
  index: number
  /** `null` for an empty slot. */
  summary: { text: string; time: string; thumbnail?: string } | null
}
export interface SaveLoadProps {
  mode: 'save' | 'load'
  slots: SaveSlotInfo[]
  /** Saving over an occupied slot asks for confirmation in the shell. */
  pick(index: number): void
  close(): void
}

export type SettingItem =
  | (SettingItemBase & { type: 'number'; value: number; min: number; max: number; step: number })
  | (SettingItemBase & { type: 'bool'; value: boolean })
  | (SettingItemBase & { type: 'enum'; value: string; options: { value: string; label: string }[] })
interface SettingItemBase {
  name: string
  label: string
  /** Validated by the shell; invalid values are ignored. */
  set(value: number | boolean | string): void
}
export interface SettingsProps {
  /** Groups in registration order; `name` is `null` for ungrouped settings. */
  groups: { name: string | null; items: SettingItem[] }[]
  close(): void
}

export interface GalleryProps {
  cg: { name: string; url: string | null; unlocked: boolean }[]
  endings: { name: string; unlocked: boolean }[]
  music: { asset: string; title: string; unlocked: boolean }[]
  /** Asset of the track playing in the music room, or `null`. */
  playing: string | null
  /** Plays an unlocked track, or stops with `null`. */
  play(asset: string | null): void
  close(): void
}

export interface ConfirmProps {
  message: string
  confirm(): void
  cancel(): void
}

export interface SystemSlotProps {
  'system.splash': SplashProps
  'system.title': TitleProps
  'system.menu': MenuProps
  'system.saveload': SaveLoadProps
  'system.settings': SettingsProps
  'system.gallery': GalleryProps
  'system.confirm': ConfirmProps
}
