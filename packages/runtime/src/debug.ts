import {
  applyPreset,
  type ExecutionWhere,
  executionWhere,
  type JsonObject,
  jumpState,
  type LoadResult,
  patchState,
  type ReadonlyJson,
  Recorder,
  type Recording,
  reloadVm,
  type SaveData,
  type StatePatch,
  type StatePreset,
  sourceLocation,
  type Vm,
  type VmOptions,
  type VmSnapshot,
  validatePreset,
} from '@hoshigraph/core'
import type { BundleDiagnostic, ReloadReport } from './types'

export interface ProgramOutline {
  labels: { name: string; file: string; line: number; params: number }[]
  vars: JsonObject
  persistent: JsonObject
  slices: string[]
}
export interface DebugIssues {
  compile: BundleDiagnostic[]
  runtime: BundleDiagnostic[]
}
export type DebugMethods = {
  'state.get': { params: Record<string, never>; result: VmSnapshot }
  'state.set': { params: StatePatch; result: null }
  'exec.where': { params: Record<string, never>; result: ExecutionWhere }
  'exec.jump': { params: { label: string; preset?: string }; result: null }
  'program.outline': { params: Record<string, never>; result: ProgramOutline }
  'presets.list': { params: Record<string, never>; result: string[] }
  'presets.apply': { params: { name: string }; result: null }
  'presets.save': { params: { name: string; from?: string }; result: null }
}
export type DebugNotifications = {
  diagnostic: DebugIssues
  reloaded: ReloadReport
}

export interface PresetStore {
  list(): Promise<string[]>
  read(name: string): Promise<StatePreset>
  write(name: string, preset: StatePreset): Promise<void>
}
export interface DebugTarget {
  vm(): Vm | null
  options(): VmOptions
  lines(): Record<string, number[]>
  restore(save: ReadonlyJson<SaveData>, persistent: NonNullable<VmOptions['persistent']>): void
}
export class DebugError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
}
export type DebugNotification = {
  [M in keyof DebugNotifications]: { method: M; params: DebugNotifications[M] }
}[keyof DebugNotifications]

/** Shared in-page and JSON-RPC dispatcher. It never writes a live VM state. */
export class DebugSession {
  private store: PresetStore | undefined
  private listeners = new Set<(notification: DebugNotification) => void>()
  constructor(private readonly target: DebugTarget) {}
  connect(store: PresetStore): void {
    this.store = store
  }
  subscribe(listener: (notification: DebugNotification) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  notify(
    ...[method, params]: {
      [M in keyof DebugNotifications]: [method: M, params: DebugNotifications[M]]
    }[keyof DebugNotifications]
  ): void {
    for (const listener of this.listeners) listener({ method, params } as DebugNotification)
  }
  async call<M extends keyof DebugMethods>(
    method: M,
    params: DebugMethods[M]['params'],
  ): Promise<DebugMethods[M]['result']> {
    return (await this.handle(method, params)) as DebugMethods[M]['result']
  }
  async handle(method: string, params: unknown): Promise<unknown> {
    if (
      ![
        'state.get',
        'state.set',
        'exec.where',
        'exec.jump',
        'program.outline',
        'presets.list',
        'presets.apply',
        'presets.save',
      ].includes(method)
    )
      throw new DebugError(-32601, `Method not found: ${method}`)
    try {
      const args = params === undefined ? {} : params
      if (!args || typeof args !== 'object' || Array.isArray(args))
        throw new TypeError('Expected object parameters')
      const values = args as Record<string, unknown>
      const fields = (...allowed: string[]) => {
        const unknown = Object.keys(values).filter((key) => !allowed.includes(key))
        if (unknown.length) throw new TypeError(`Unknown parameters: ${unknown.join(', ')}`)
      }
      const text = (key: string): string => {
        const value = values[key]
        if (typeof value !== 'string' || !value) throw new TypeError(`Expected nonempty ${key}`)
        return value
      }
      const current = (): Vm => {
        const vm = this.target.vm()
        if (!vm) throw new DebugError(-32000, 'No running game')
        return vm
      }
      const store = (): PresetStore => {
        if (!this.store) throw new DebugError(-32000, 'Preset server is not connected')
        return this.store
      }
      const options = this.target.options()
      switch (method) {
        case 'program.outline': {
          fields()
          const lines = this.target.lines()
          const outline: ProgramOutline = {
            labels: Object.values(options.program.labels)
              .map((label) => {
                const { file, line } = sourceLocation(options.program, label.src, lines)
                return { name: label.name, file, line, params: label.params.length }
              })
              .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)),
            vars: options.program.state,
            persistent: options.program.persistent,
            slices: Object.keys(options.slices ?? {}).sort(),
          }
          return structuredClone(outline)
        }
        case 'state.get': {
          fields()
          const vm = current()
          return structuredClone({ state: vm.state, persistent: vm.persistent })
        }
        case 'state.set': {
          fields('vars', 'slices', 'persistent')
          validatePreset(values)
          const vm = current()
          const patched = patchState(options.program, vm.save(), vm.persistent, values)
          this.target.restore(patched.save, patched.persistent)
          return null
        }
        case 'exec.where':
          fields()
          return executionWhere(options.program, current().save(), this.target.lines())
        case 'exec.jump': {
          fields('label', 'preset')
          const label = text('label')
          // Validate before reading a preset or changing anything.
          const target = options.program.labels[label]
          if (!Object.hasOwn(options.program.labels, label) || !target || target.params.length)
            throw new TypeError(`Jump requires an existing label without parameters: ${label}`)
          const base =
            values.preset === undefined
              ? {
                  save: current().save(),
                  persistent: structuredClone(current().persistent) as NonNullable<
                    VmOptions['persistent']
                  >,
                }
              : applyPreset(options, await store().read(text('preset')))
          this.target.restore(jumpState(options.program, base.save, label), base.persistent)
          return null
        }
        case 'presets.list':
          fields()
          return store().list()
        case 'presets.apply': {
          fields('name')
          const applied = applyPreset(options, await store().read(text('name')))
          this.target.restore(applied.save, applied.persistent)
          return null
        }
        case 'presets.save': {
          fields('name', 'from')
          const vm = current()
          const preset: StatePreset = {
            vars: Object.fromEntries(
              Object.entries(vm.state.vars).filter(([name]) =>
                Object.hasOwn(options.program.state, name),
              ),
            ) as JsonObject,
            slices: structuredClone(vm.state.slices) as StatePreset['slices'],
            persistent: Object.fromEntries(
              Object.entries(vm.persistent.vars).filter(([name]) =>
                Object.hasOwn(options.program.persistent, name),
              ),
            ) as JsonObject,
          }
          if (values.from !== undefined) {
            const from = text('from')
            jumpState(options.program, vm.save(), from)
            preset.from = from
          }
          await store().write(text('name'), preset)
          return null
        }
      }
    } catch (error) {
      if (error instanceof DebugError) throw error
      throw new DebugError(-32602, error instanceof Error ? error.message : String(error))
    }
  }
}

/** Every replacement owns a fresh recording, including the repaired successor save. */
export interface DevelopmentVm {
  start(options: VmOptions): Vm
  load(options: VmOptions, save: ReadonlyJson<SaveData>): LoadResult
  reload: typeof reloadVm
  recording(): Recording | null
}
export function createDevelopmentVm(): DevelopmentVm {
  let recorder: Recorder | undefined
  const factory = {
    start(options: VmOptions): Vm {
      recorder = Recorder.start(options)
      return recorder.vm
    },
    load(options: VmOptions, save: ReadonlyJson<SaveData>): LoadResult {
      const result = Recorder.load(options, save)
      if (result.kind === 'resumed') {
        recorder = result.recorder
        return { kind: 'resumed', vm: recorder.vm, report: result.report }
      }
      const restart = result.restart
      return {
        kind: 'changed',
        report: result.report,
        ...(restart
          ? {
              restart: () => {
                recorder = restart()
                return recorder.vm
              },
            }
          : {}),
      }
    },
  }
  return {
    ...factory,
    reload: (old, options, save, sourceLines) => reloadVm(old, options, save, sourceLines, factory),
    recording: () => recorder?.recording() ?? null,
  }
}
