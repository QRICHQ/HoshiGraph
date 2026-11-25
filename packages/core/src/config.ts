import type { LintCode } from '@hoshigraph/script'

import type { SaveData } from './vm/save'

/** Authoring shape; project validates these fields and supplies defaults. */
export interface GameConfig {
  screens?: {
    splash?: { src: string; duration?: number; skippable?: boolean }[] | false
    title?: { background?: string; music?: string } | false
  }
  gallery?: {
    cg?: string[]
    music?: { asset: string; title: string }[]
    /** Display titles keyed by `@end` name (D197); the list itself comes from the script. */
    endings?: Record<string, string>
  }
  migrate?: (save: SaveData, fromVersion: string) => SaveData
  id?: string
  title?: string
  version?: string
  entry?: { label: string }
  plugins?: string[]
  aliases?: Record<string, string>
  lint?: Partial<Record<LintCode, 'off' | 'info' | 'warning' | 'error'>>
}
