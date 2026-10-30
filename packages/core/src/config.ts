import type { LintCode } from '@hoshigraph/script'

import type { SaveData } from './vm/save'

/** Authoring shape; project validates these fields and supplies defaults. */
export interface GameConfig {
  migrate?: (save: SaveData, fromVersion: string) => SaveData
  id?: string
  title?: string
  version?: string
  entry?: { label: string }
  plugins?: string[]
  aliases?: Record<string, string>
  lint?: Partial<Record<LintCode, 'off' | 'info' | 'warning' | 'error'>>
}
