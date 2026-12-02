import type { Recording } from '../headless/types'
import type { SaveData } from '../vm/save'
import type { VmOptions } from '../vm/state'
import type { Insets, Rect } from './viewport'

export interface CaptureReport {
  slots: { slot: string; box: Rect }[]
  diagnostics: { code: string; severity: 'error' | 'warning' | 'info'; message: string }[]
}
export interface HoshiCapture {
  /**
   * `persistent` and `read` come from the located VM: they are not part of a save, yet views and
   * slots can show them (e.g. already chosen options).
   */
  show(request: {
    save: SaveData
    insets: Insets
    persistent?: VmOptions['persistent']
    read?: string[]
  }): Promise<CaptureReport>
  replay(request: { recording: Recording; tick: number; insets: Insets }): Promise<CaptureReport>
}

declare global {
  interface Window {
    __hoshiCapture?: HoshiCapture
  }
}
