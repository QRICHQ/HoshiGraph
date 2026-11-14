/**
 * Props contracts of the standard UI slots (D160). Producers (std-vn), the default
 * components (ui-kit), and replacement components all depend only on these types.
 */
import type { JsonValue } from '@hoshigraph/script'

/** A text run scheduled for typewriter display. */
export type ScheduledRun =
  | { text: string; at: number; until: number; style?: RunStyle }
  /** Inline motion for the speaker, fired when the reveal reaches `at`. */
  | { motion: string; args: JsonValue[]; at: number }
  /** Inline presentational command (D163), fired when the reveal reaches `at`. */
  | { command: { op: string; args: Record<string, JsonValue> }; at: number }
  | { br: true; at: number }

export interface RunStyle {
  bold?: true
  italic?: true
  underline?: true
  strike?: true
  color?: string
  /** Relative font size. */
  size?: number
  /** Ruby annotation; `text` is the base. */
  ruby?: string
  /** Plugin tags still open at this run, outermost first. */
  tags?: { name: string; arg?: JsonValue }[]
}

export interface TextboxProps {
  /** Display name, or `null` for narration. */
  speaker: string | null
  /** Character id for styling and side images, or `null`. */
  character: string | null
  color: string | null
  /** Runs of all segments shown so far; earlier segments have `at <= 0`. */
  runs: ScheduledRun[]
  /** Tick at which the current segment started. */
  since: number
  /** The current segment was completed early by the player. */
  complete: boolean
  /** Whether this line has been read before (skip-read, styling). */
  read: boolean
  /** Plays an inline motion on the speaker; no-op for narration. */
  onMotion(name: string, args: JsonValue[]): void
}

export interface ChoiceOption {
  runs: ScheduledRun[]
  /** Chosen in an earlier playthrough. */
  chosen: boolean
  select(): void
}
export interface ChoiceProps {
  options: ChoiceOption[]
  timeout: { since: number; deadline: number } | null
  style: string | null
}

export interface InputProps {
  prompt: string
  /** Used when the player submits an empty value. */
  defaultValue: string
  submit(value: string): void
}

export interface SlotProps {
  'dialog.textbox': TextboxProps
  'dialog.choice': ChoiceProps
  'dialog.input': InputProps
}
export type SlotName = keyof SlotProps
