import type { LoadReport, ReadonlyJson, SaveData, VmOperation, VmOptions } from '../index'
import { RUNTIME_VERSION, Vm } from '../index'
import { Capture, type StateCapture, stateHash } from './hash'
import type { Recording, RecordingEntry } from './types'
import { jsonCopy } from './validation'

export type RecorderLoadResult =
  | { kind: 'resumed'; recorder: Recorder; report: LoadReport }
  | { kind: 'changed'; report: LoadReport; restart?: () => Recorder }
export class Recorder {
  readonly vm: Vm
  private readonly file: Recording
  private pending: StateCapture
  private pendingEntry: RecordingEntry | undefined
  private constructor(
    vm: Vm,
    file: Recording,
    private readonly capture: Capture,
  ) {
    this.vm = vm
    this.file = file
    this.pending = capture.take(vm)
  }
  private static create(
    options: VmOptions,
    save?: ReadonlyJson<SaveData>,
  ): Recorder | RecorderLoadResult {
    const capture = new Capture()
    let recorder: Recorder | undefined
    const opts = { ...options, host: capture.host(options.host, (op) => recorder?.operation(op)) }
    // Retain external inputs before VM construction or migration can observe them.
    const file: Recording = jsonCopy({
      format: 1,
      runtime: RUNTIME_VERSION,
      game: options.game ?? null,
      content: options.content ?? null,
      options: {
        seed: options.seed,
        entry: options.entry,
        rollback: options.rollback ?? 200,
        stepLimit: options.stepLimit ?? 100_000,
        dev: options.dev ?? false,
        ...(options.keepDeletedVars === undefined
          ? {}
          : { keepDeletedVars: options.keepDeletedVars }),
        ...(options.deferExecution === undefined ? {} : { deferExecution: options.deferExecution }),
      },
      initial: {
        persistent: options.persistent ?? {},
        read: [...(options.read ?? [])],
        settings: options.settings ?? {},
        save: (save ?? null) as SaveData | null,
        restart: false,
      },
      start: '',
      entries: [],
    })
    const build = (vm: Vm, restart: boolean): Recorder => {
      const header = jsonCopy(file)
      header.initial.restart = restart
      recorder = new Recorder(vm, header, capture)
      return recorder
    }
    if (save === undefined) return build(Vm.start(opts), false)
    const loaded = Vm.load(opts, save)
    if (loaded.kind === 'resumed')
      return { kind: 'resumed', recorder: build(loaded.vm, false), report: loaded.report }
    const restart = loaded.restart
    return {
      kind: 'changed',
      report: loaded.report,
      ...(restart
        ? {
            restart: () => {
              const capture = new Capture()
              let next: Recorder | undefined
              opts.host = capture.host(options.host, (op) => next?.operation(op))
              const header = jsonCopy(file)
              header.initial.restart = true
              next = new Recorder(restart(), header, capture)
              return next
            },
          }
        : {}),
    }
  }
  static start(options: VmOptions): Recorder {
    return Recorder.create(options) as Recorder
  }
  static load(options: VmOptions, save: ReadonlyJson<SaveData>): RecorderLoadResult {
    return Recorder.create(options, save) as RecorderLoadResult
  }
  private finalize(): void {
    if (this.pendingEntry) this.pendingEntry.hash ??= stateHash(this.pending)
    else if (!this.file.start) this.file.start = stateHash(this.pending)
  }
  private operation(op: VmOperation): void {
    const snapshot = this.capture.take(this.vm)
    if (
      op.op === 'advance' &&
      this.pendingEntry?.op === 'advance' &&
      this.pendingEntry.to === op.tick
    ) {
      this.pendingEntry.to = op.to
      delete this.pendingEntry.hash
      snapshot.effects = [...this.pending.effects, ...snapshot.effects]
    } else {
      this.finalize()
      this.pendingEntry = jsonCopy(op)
      this.file.entries.push(this.pendingEntry)
    }
    this.pending = snapshot
  }
  recording(): Recording {
    this.finalize()
    return jsonCopy(this.file)
  }
}
