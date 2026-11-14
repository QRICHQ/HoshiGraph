import type { JsonValue } from '@hoshigraph/script'
import type {
  ContentId,
  GameId,
  Input,
  JsonObject,
  PromptSite,
  RuntimeDiagnostic,
  SaveData,
  Vm,
  VmOperation,
  VmOptions,
  Waiting,
} from '../index'

export type RecordingEntry = VmOperation & { hash?: string }
export interface Recording {
  format: 1
  runtime: string
  game: GameId | null
  content: ContentId | null
  options: {
    seed: number
    entry: string
    rollback: number
    stepLimit: number
    dev: boolean
    keepDeletedVars?: boolean
    deferExecution?: boolean
  }
  initial: {
    persistent: NonNullable<VmOptions['persistent']>
    read: string[]
    settings: JsonObject
    save: SaveData | null
    restart: boolean
  }
  start: string
  entries: RecordingEntry[]
}
export type ReplayContent = Omit<
  VmOptions,
  'seed' | 'entry' | 'persistent' | 'read' | 'settings' | 'rollback' | 'stepLimit' | 'dev' | 'host'
>
export interface ReplayResult {
  ok: boolean
  contentChanged: boolean | null
  runtimeChanged: boolean
  applied: number
  divergence?: {
    entry: number
    op: string
    tick: number
    reason: 'load' | 'tick' | 'hash' | 'op'
    expected?: string
    actual?: string
  }
  vm: Vm | null
}
export type Answer =
  | { option: number }
  | { input: Input }
  | { emit: { name: string; args: JsonValue[] } }
  | { wait: number | 'next' }
export type Driver = (
  site: PromptSite,
  info: { tick: number; next: number | null },
) => Answer | null
export interface TranscriptEntry {
  tick: number
  label: string
  id: string
  op: string
  kind: string | null
  show: JsonValue | null
  answer: Answer
  input?: Input
}
export interface DriveResult {
  outcome: 'ended' | 'halted' | 'stuck' | 'stopped' | 'limit' | 'error'
  reason?: 'driver' | 'invalid-answer'
  ending?: string | null
  diagnostic?: RuntimeDiagnostic
  site?: PromptSite
  waiting?: Waiting
  tick: number
  transcript: TranscriptEntry[]
}
export interface DriveLimits {
  answers?: number
  ticks?: number
}
export interface RoundTripReport {
  ok: boolean
  points: number
  failures: { at: number; reason: 'not-resumed' | 'run-on-load' | 'differs'; detail: string }[]
}
