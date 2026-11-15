import type { IRProgram } from '@hoshigraph/script'
import { isJsonValue } from '../expr/values'
import { RUNTIME_VERSION } from '../version'
import { frameAt, locate } from './path'
import type { SaveData } from './save'
import {
  type Activation,
  copy,
  type Fiber,
  type Frame,
  initial,
  type JsonObject,
  type PersistentState,
  type ReadonlyJson,
  type VmOptions,
} from './state'

export interface SourceLocation {
  file: string
  line: number
  /** One-based UTF-16 column. */
  col: number
  offset: number
}
interface ExecutionActivation extends ReadonlyJson<Activation> {
  source: SourceLocation
  op: string
}
interface ExecutionFrame extends Omit<ReadonlyJson<Frame>, 'path'> {
  source: SourceLocation
  path: ExecutionActivation[]
}
interface ExecutionFiber extends Omit<ReadonlyJson<Fiber>, 'frames'> {
  frames: ExecutionFrame[]
}
export interface ExecutionWhere {
  foreground: string[]
  fibers: ExecutionFiber[]
}

/** Without a line table, treat the source as a single UTF-16 line. */
export function sourceLocation(
  program: IRProgram,
  src: { f: number; s: number },
  lines: Record<string, number[]> = {},
): SourceLocation {
  const file = program.files[src.f] ?? '<unknown>'
  const starts = lines[file]
  const index = starts?.findLastIndex((start) => start <= src.s) ?? -1
  return {
    file,
    line: Math.max(0, index) + 1,
    col: src.s - (starts?.[index] ?? 0) + 1,
    offset: src.s,
  }
}

export interface StatePatch {
  vars?: JsonObject
  slices?: JsonObject
  /** Declared @persistent variables, not the persistence envelope. */
  persistent?: JsonObject
}
export interface StatePreset extends StatePatch {
  from?: string
}

export function validatePreset(value: unknown): asserts value is StatePreset {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !isJsonValue(value))
    throw new TypeError('Expected a JSON preset object')
  for (const [key, item] of Object.entries(value)) {
    if (key === 'from' && typeof item === 'string' && item.length > 0) continue
    if (
      ['vars', 'slices', 'persistent'].includes(key) &&
      item !== null &&
      typeof item === 'object' &&
      !Array.isArray(item)
    )
      continue
    throw new TypeError(`Invalid preset field: ${key}`)
  }
}
export function validatePresetVars(program: IRProgram, preset: StatePatch): void {
  const unknown = [
    ...Object.keys(preset.vars ?? {})
      .filter((name) => !Object.hasOwn(program.state, name))
      .map((name) => `vars.${name}`),
    ...Object.keys(preset.persistent ?? {})
      .filter((name) => !Object.hasOwn(program.persistent, name))
      .map((name) => `persistent.${name}`),
  ].sort()
  if (unknown.length) throw new TypeError(`Unknown declared variables: ${unknown.join(', ')}`)
}
export function patchState(
  program: IRProgram,
  save: ReadonlyJson<SaveData>,
  persistent: ReadonlyJson<PersistentState>,
  patch: StatePatch,
): { save: SaveData; persistent: PersistentState } {
  validatePreset(patch)
  if ('from' in patch) throw new TypeError('state.set does not accept from')
  validatePresetVars(program, patch)
  const result = copy(save) as SaveData
  result.state.vars = { ...result.state.vars, ...copy(patch.vars) }
  result.state.slices = { ...result.state.slices, ...copy(patch.slices) }
  return {
    save: result,
    persistent: {
      vars: { ...(copy(persistent.vars) as JsonObject), ...copy(patch.persistent) },
      plays: copy(persistent.plays) as JsonObject,
    },
  }
}
export function jumpState(
  program: IRProgram,
  save: ReadonlyJson<SaveData>,
  label: string,
): SaveData {
  const target = Object.hasOwn(program.labels, label) ? program.labels[label] : undefined
  if (!target || target.params.length)
    throw new TypeError(`Jump requires an existing label without parameters: ${label}`)
  const result = copy(save) as SaveData
  const state = result.state
  const id = `f${++state.seq}`
  state.fibers = [
    { id, kind: 'main', epoch: state.epoch, frames: [frameAt(program, label)], effectsUntil: 0 },
  ]
  state.foreground = [id]
  state.queue = []
  state.timers = []
  delete state.ended
  return result
}
/** Build a fresh save before any entry command runs, so presets affect the very first command. */
export function applyPreset(
  options: VmOptions,
  preset: StatePreset,
): { save: SaveData; persistent: PersistentState } {
  validatePreset(preset)
  const snapshot = initial(options)
  const save: SaveData = {
    format: 1,
    runtime: RUNTIME_VERSION,
    game: options.game ?? null,
    content: options.content ?? null,
    state: snapshot.state,
  }
  const { from, ...patch } = preset
  const result = patchState(options.program, save, snapshot.persistent, patch)
  result.save = jumpState(options.program, result.save, from ?? options.entry)
  return result
}
export function executionWhere(
  program: IRProgram,
  save: ReadonlyJson<SaveData>,
  lines: Record<string, number[]> = {},
): ExecutionWhere {
  const location = (src: { f: number; s: number }) => sourceLocation(program, src, lines)
  return {
    foreground: [...save.state.foreground],
    fibers: save.state.fibers.map((fiber) => ({
      ...fiber,
      frames: fiber.frames.map((frame) => ({
        ...frame,
        source: location(program.labels[frame.label]?.src ?? { f: 0, s: 0 }),
        path: frame.path.map((act, depth) => {
          const { node } = locate(program, frame, depth)
          return { ...act, source: location(node.src), op: node.op }
        }),
      })),
    })),
  }
}
