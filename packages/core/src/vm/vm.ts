import type { JsonValue, SrcRef } from '@hoshigraph/script'
import { Immer } from 'immer'
import { RuntimeError } from '../diagnostics'
import { SeededRandom } from '../expr/random'
import type { MountContext, Signal } from '../plugin/types'
import { type CallbackSite, commandContext, duration, json, own } from './commands'
import { Execution, type ExecutionServices, parkedData, type UiCallback, waiting } from './core-ops'
import { frameAt, locate } from './path'
import { type DueEvent, due, nextTick } from './queue'
import {
  type Activation,
  copy,
  deepFreeze,
  type GameState,
  initial,
  type PersistentState,
  type ReadonlyJson,
  type RuntimeDiagnostic,
  type VmLogEntry,
  type VmOptions,
  type VmSnapshot,
} from './state'
import { Transaction } from './transaction'

export class Vm {
  private readonly immer: Immer
  private committed: VmSnapshot
  private stopped = false
  private failure: RuntimeDiagnostic | undefined
  private countTick = -1
  private steps = 0
  private readonly limit: number
  private constructor(
    private readonly options: VmOptions,
    snapshot?: VmSnapshot,
  ) {
    this.limit = options.stepLimit === undefined ? 100_000 : options.stepLimit
    if (!Number.isSafeInteger(this.limit) || this.limit <= 0)
      throw new RangeError('stepLimit must be a positive safe integer')
    this.immer = new Immer({ autoFreeze: options.dev ?? false })
    if (options.dev) deepFreeze(options.data)
    this.committed = snapshot ? copy(snapshot) : initial(options)
    if (options.dev) deepFreeze(this.committed)
  }
  static start(options: VmOptions): Vm {
    const vm = new Vm(options)
    vm.edit((tx) => {
      new SeededRandom(tx.draft.state.rng)
      const frame = frameAt(options.program, options.entry)
      const count = options.program.labels[options.entry]?.params.length ?? 0
      if (count)
        throw new RuntimeError('HS6028', { label: options.entry, expected: count, actual: 0 })
      tx.draft.state.fibers.push({
        id: `f${++tx.draft.state.seq}`,
        kind: 'main',
        epoch: 0,
        frames: [frame],
        effectsUntil: 0,
        holdsForeground: true,
      })
    })
    vm.drive()
    return vm
  }
  /** Same program and compatible plugin schemas/code are a precondition; no C5.2 resolution. */
  static resume(options: VmOptions, snapshot: VmSnapshot): Vm {
    json(snapshot, 'Snapshot')
    const vm = new Vm(options, snapshot)
    const callbacks: UiCallback[] = []
    try {
      for (const fiber of vm.committed.state.fibers)
        for (const frame of fiber.frames)
          for (let i = 0; i < frame.path.length; i++) {
            const act = frame.path[i]
            if (act?.instance && waiting(act))
              callbacks.push({
                kind: 'mount',
                site: { fiber, frame, act, node: locate(options.program, frame, i).node },
              })
          }
      vm.ui(callbacks)
      vm.drive()
    } catch (error) {
      vm.halt(error)
    }
    return vm
  }
  get status(): 'running' | 'ended' | 'halted' {
    return this.stopped ? 'halted' : this.committed.state.ended ? 'ended' : 'running'
  }
  get diagnostic(): RuntimeDiagnostic | undefined {
    return this.failure
  }
  get state(): ReadonlyJson<GameState> {
    return this.committed.state
  }
  get persistent(): ReadonlyJson<PersistentState> {
    return this.committed.persistent
  }
  snapshot(): VmSnapshot {
    return this.committed
  }
  input(input: { kind: string; [k: string]: JsonValue }): void {
    if (this.status !== 'running') return
    this.edit((tx) => {
      json(input, 'Input')
      tx.draft.state.queue.push({
        tick: tx.draft.state.clock.tick,
        seq: ++tx.draft.state.seq,
        input: copy(input),
      })
    })
  }
  advance(ticks: number): void {
    if (this.status !== 'running') return
    try {
      duration(ticks)
      duration(this.committed.state.clock.tick + ticks)
    } catch (error) {
      this.halt(error)
      return
    }
    const end = this.committed.state.clock.tick + ticks
    this.drive()
    while (this.status === 'running') {
      const events = due(this.committed.state)
      if (events.length) {
        for (const event of events) {
          if (this.stopped) return
          this.event(event)
          this.drive()
        }
        continue
      }
      if (this.committed.state.clock.tick >= end) break
      const tick = nextTick(this.committed.state, end)
      this.edit((tx) => {
        tx.draft.state.clock.tick = tick
      })
    }
  }
  private log(entry: VmLogEntry): void {
    try {
      this.options.host?.log?.(entry)
    } catch {
      /* Host sinks never determine logic. */
    }
  }
  private count(): void {
    if (this.countTick !== this.committed.state.clock.tick) {
      this.countTick = this.committed.state.clock.tick
      this.steps = 0
    }
    if (++this.steps > this.limit) throw new RuntimeError('HS6026', { limit: this.limit })
  }
  private services(): ExecutionServices {
    return {
      options: this.options,
      immer: this.immer,
      count: () => this.count(),
      stale: () => this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick }),
    }
  }
  private currentSite(fiber = this.committed.state.fibers[0]): CallbackSite | undefined {
    const frame = fiber?.frames.at(-1)
    if (!fiber || !frame?.path.length) return undefined
    return {
      fiber,
      frame,
      act: frame.path.at(-1) as Activation,
      node: locate(this.options.program, frame).node,
    }
  }
  private halt(error: unknown, site?: CallbackSite, callback?: string): void {
    const runtime =
      error instanceof RuntimeError
        ? error
        : new RuntimeError('HS6021', {
            callback: callback ?? 'runtime',
            message: error instanceof Error ? error.message : String(error),
          })
    const fallback: SrcRef = this.options.program.labels[this.options.entry]?.src ?? {
      f: 0,
      s: 0,
      e: 0,
    }
    this.failure = {
      code: runtime.code,
      message: callback ? `${callback}: ${runtime.message}` : runtime.message,
      params: { ...(runtime.params as object), ...(callback ? { callback } : {}) },
      fiber: site?.fiber.id ?? '',
      label: site?.frame.label ?? this.options.entry,
      node: site?.node.id ?? '',
      src: site?.node.src ?? fallback,
    }
    this.stopped = true
  }
  private edit(fn: (tx: Transaction) => void, site?: CallbackSite): boolean {
    let tx: Transaction | undefined
    try {
      tx = new Transaction(this.immer, this.committed, this.options.dev ?? false)
      fn(tx)
      this.committed = tx.commit()
      return true
    } catch (error) {
      tx?.discard()
      this.halt(error, site)
      return false
    }
  }
  private step(signal?: Signal, consume?: (tx: Transaction) => void, delay = false): void {
    const site = this.currentSite()
    let execution: Execution | undefined
    const ok = this.edit((tx) => {
      consume?.(tx)
      const fiber = tx.draft.state.fibers[0]
      if (!fiber) return
      execution = new Execution(this.services(), tx, fiber)
      if (delay) {
        this.count()
        execution.finish(execution.site)
      } else execution.run(signal)
    }, site)
    if (!ok || !execution) return
    for (const effect of execution.effects) {
      try {
        this.options.host?.effect?.(effect)
      } catch {
        /* Observational only. */
      }
    }
    this.ui(execution.ui)
  }
  private drive(): void {
    while (this.status === 'running') {
      const fiber = this.committed.state.fibers[0]
      const frame = fiber?.frames.at(-1)
      if (!frame) break
      const act = frame.path.at(-1)
      if (act?.wait && act.wait.kind !== 'child') break
      this.step(act?.wait?.kind === 'child' ? { kind: 'childDone' } : undefined)
    }
  }
  private event(event: DueEvent): void {
    const site = this.currentSite()
    if (event.kind === 'input') {
      if (!this.committed.state.queue.some((e) => e.seq === event.event.seq)) return
      const consume = (tx: Transaction): void => {
        tx.draft.state.queue = tx.draft.state.queue.filter((e) => e.seq !== event.event.seq)
      }
      if (site?.act.wait?.kind === 'park')
        this.step({ kind: 'input', input: event.event.input }, consume)
      else {
        this.edit(consume)
        this.log({ kind: 'dropped-input', tick: this.committed.state.clock.tick })
      }
    } else {
      const timer = event.timer
      const consume = (tx: Transaction): void => {
        tx.draft.state.timers = tx.draft.state.timers.filter((t) => t.id !== timer.id)
      }
      const exists = this.committed.state.timers.some((t) => t.id === timer.id)
      const valid =
        exists &&
        site?.fiber.id === timer.fiber &&
        (timer.instance
          ? site.act.instance === timer.instance && site.act.wait?.kind === 'park'
          : site.act.wait?.kind === 'delay')
      if (valid) this.step(timer.instance ? { kind: 'timer' } : undefined, consume, !timer.instance)
      else {
        if (exists) this.edit(consume)
        this.log({ kind: 'dropped-timer', tick: this.committed.state.clock.tick, id: timer.id })
      }
    }
  }
  private ui(callbacks: UiCallback[]): void {
    for (const entry of callbacks) {
      const fn = own(this.options.commands, entry.site.node.op)?.[entry.kind]
      if (!fn) continue
      const tx = new Transaction(this.immer, this.committed, this.options.dev ?? false)
      let ctx: ReturnType<typeof commandContext> | undefined
      try {
        this.count()
        const execution = new Execution(this.services(), tx, entry.site.fiber)
        ctx = commandContext(execution.contextServices(entry.site), false, true)
        execution.invoke(entry.kind, () =>
          fn(ctx?.ctx as MountContext, tx.view(parkedData(entry.site.act))),
        )
      } catch (error) {
        this.halt(error, entry.site, entry.kind)
        return
      } finally {
        ctx?.close()
        tx.discard()
      }
    }
  }
}
