import type { JsonValue, SrcRef } from '@hoshigraph/script'
import { Immer } from 'immer'
import { RuntimeError } from '../diagnostics'
import { SeededRandom } from '../expr/random'
import type { MountContext } from '../plugin/types'
import { type CallbackSite, commandContext, duration, json, own, readEnvironment } from './commands'
import { Execution, type ExecutionServices, parkedData, type UiCallback, waiting } from './core-ops'
import { blockEvent, type DeliveryContext, deliver, delivery, resolveEvent } from './events'
import { indexSites, instanceSite, siteAt } from './fibers'
import { handoff, holder } from './lock'
import { frameAt, locate } from './path'
import { type DueEvent, due, nextTick } from './queue'
import {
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
  private callbacks = 0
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
      })
      tx.draft.state.foreground = tx.draft.state.fibers.map((f) => f.id)
    })
    vm.settleHandoffs()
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
      vm.settleHandoffs()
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
    this.assertNotCallback()
    if (this.status !== 'running') return
    this.edit((tx) => {
      json(input, 'Input')
      if (
        typeof input.kind !== 'string' ||
        (input.kind === 'event' &&
          (typeof input.target !== 'string' ||
            typeof input.name !== 'string' ||
            !Array.isArray(input.args)))
      )
        throw new RuntimeError('HS6023', { name: 'Event input shape' })
      tx.draft.state.queue.push({
        tick: tx.draft.state.clock.tick,
        seq: ++tx.draft.state.seq,
        input: copy(input),
      })
    })
  }
  advance(ticks: number): void {
    this.assertNotCallback()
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
      const events = this.batch()
      if (events.length) {
        this.dispatchBatch(events)
        continue
      }
      if (this.committed.state.clock.tick >= end) break
      const tick = nextTick(this.committed.state, end)
      this.edit((tx) => {
        tx.draft.state.clock.tick = tick
      })
    }
  }
  private assertNotCallback(): void {
    if (this.callbacks) throw new RuntimeError('HS6034', {})
  }
  private callback<T>(fn: () => T): T {
    this.callbacks++
    try {
      return fn()
    } finally {
      this.callbacks--
    }
  }
  private uiEmit(instance: string, epoch: number, name: string, args: JsonValue[]): void {
    this.assertNotCallback()
    try {
      const site = instanceSite(this.options, this.committed.state, instance)
      if (!site || epoch !== this.committed.state.epoch) throw new RuntimeError('HS6024', {})
      json(args, 'Event arguments')
      const event = resolveEvent(this.options, site, name, args)
      this.input({ kind: 'event', ...event })
    } catch (error) {
      if (this.options.dev) throw error
      this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick, id: instance })
    }
  }
  private log(entry: VmLogEntry): void {
    try {
      this.callback(() => this.options.host?.log?.(entry))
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
      callback: (fn) => this.callback(fn),
      uiEmit: (instance, epoch, name, args) => this.uiEmit(instance, epoch, name, args),
      stale: () => this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick }),
    }
  }
  private currentSite(fiber = holder(this.committed.state)): CallbackSite | undefined {
    return fiber && siteAt(this.options, fiber)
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
  private execute(
    fn: (execution: Execution) => void,
    fiberId = holder(this.committed.state)?.id,
  ): void {
    const fiber = this.committed.state.fibers.find((f) => f.id === fiberId)
    const site = this.currentSite(fiber)
    let execution: Execution | undefined
    const ok = this.edit((tx) => {
      const draftFiber = tx.draft.state.fibers.find((f) => f.id === fiberId)
      if (!draftFiber) return
      execution = new Execution(this.services(), tx, draftFiber)
      fn(execution)
    }, site)
    if (!ok || !execution) return
    for (const effect of execution.effects) {
      try {
        this.callback(() => this.options.host?.effect?.(effect))
      } catch {
        /* Observational only. */
      }
    }
    this.ui(execution.ui)
  }
  private probe(): DeliveryContext {
    const snapshot = this.committed
    const index = indexSites(this.options, snapshot.state)
    return {
      options: this.options,
      state: snapshot.state,
      index,
      atHandoff: handoff(this.options, snapshot.state, index),
      env: (site) =>
        readEnvironment(
          this.options,
          snapshot,
          site,
          (fn) => this.callback(fn),
          () => this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick }),
        ),
    }
  }
  private batch(): DueEvent[] {
    const candidates = due(this.committed.state)
    if (!candidates.length) return []
    try {
      const context = this.probe()
      return candidates.filter((item) => {
        if (item.kind === 'queued') {
          const event = blockEvent(item.event)
          return !event || delivery(context, event).kind !== 'defer'
        }
        const fiber = context.index?.fibers.get(item.timer.fiber)
        return !fiber || fiber.kind === 'background' || fiber.id === context.index?.holder?.id
      })
    } catch (error) {
      this.halt(error, this.currentSite())
      return []
    }
  }
  private handoffEvent(): boolean {
    try {
      const context = this.probe()
      return this.committed.state.queue.some((entry) => {
        if (entry.tick > context.state.clock.tick) return false
        const event = blockEvent(entry)
        return event !== undefined && delivery(context, event).kind === 'background'
      })
    } catch (error) {
      this.halt(error, this.currentSite())
      return false
    }
  }
  private dispatchBatch(events: DueEvent[]): void {
    for (const event of events) {
      if (this.stopped) break
      this.event(event)
      this.drive()
    }
  }
  private settleHandoffs(): void {
    while (this.drive() && this.status === 'running') this.dispatchBatch(this.batch())
  }
  /** Pause before a handoff so the ordered, frozen batch owns every dispatch. */
  private drive(): boolean {
    while (this.status === 'running') {
      const fiber = holder(this.committed.state)
      const frame = fiber?.frames.at(-1)
      if (!frame) break
      const state = this.committed.state
      const event = state.queue.length > 0 && handoff(this.options, state) && this.handoffEvent()
      if (this.stopped) break
      if (event) return true
      const act = frame.path.at(-1)
      if (act?.wait && act.wait.kind !== 'child') break
      this.execute((execution) =>
        execution.run(act?.wait?.kind === 'child' ? { kind: 'childDone' } : undefined),
      )
    }
    return false
  }
  private event(item: DueEvent): void {
    let log: VmLogEntry | undefined
    const fiberId = item.kind === 'timer' ? item.timer.fiber : holder(this.committed.state)?.id
    // Invalid timers still have a dispatch step on the current holder.
    const selected = this.committed.state.fibers.some((f) => f.id === fiberId)
      ? fiberId
      : holder(this.committed.state)?.id
    if (!selected) {
      if (item.kind === 'timer' && this.edit(() => this.count()))
        this.log({
          kind: 'dropped-timer',
          tick: this.committed.state.clock.tick,
          id: item.timer.id,
        })
      return
    }
    this.execute((execution) => {
      const state = execution.tx.draft.state
      if (item.kind === 'queued' && !state.queue.some((e) => e.seq === item.event.seq)) return
      if (item.kind === 'queued') {
        const event = blockEvent(item.event)
        const result =
          event &&
          delivery(
            {
              options: this.options,
              state,
              env: (site) => execution.env(site, 'read'),
            },
            event,
          )
        if (result?.kind === 'defer') return
        state.queue = state.queue.filter((e) => e.seq !== item.event.seq)
        if (event && result) {
          this.count()
          if ('site' in result) deliver(execution, event, result)
          else
            log = {
              kind: result.kind as 'dropped-event' | 'unhandled-event',
              tick: state.clock.tick,
              id: event.target,
            }
        } else {
          const site = siteAt(this.options, execution.fiber)
          if (site?.act.wait?.kind === 'park' && 'input' in item.event)
            execution.run({ kind: 'input', input: item.event.input })
          else {
            this.count()
            log = { kind: 'dropped-input', tick: state.clock.tick }
          }
        }
      } else {
        const timer = item.timer
        if (execution.fiber.kind !== 'background' && execution.fiber.id !== holder(state)?.id)
          return
        const exists = state.timers.some((t) => t.id === timer.id)
        const site = siteAt(this.options, execution.fiber)
        const valid =
          exists &&
          site?.fiber.id === timer.fiber &&
          (timer.instance
            ? site.act.instance === timer.instance && site.act.wait?.kind === 'park'
            : site.act.wait?.kind === 'delay')
        state.timers = state.timers.filter((t) => t.id !== timer.id)
        if (valid) {
          if (timer.instance) execution.run({ kind: 'timer' })
          else {
            this.count()
            execution.finish(execution.site)
          }
        } else {
          this.count()
          log = { kind: 'dropped-timer', tick: state.clock.tick, id: timer.id }
        }
      }
    }, selected)
    if (log && !this.stopped) this.log(log)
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
