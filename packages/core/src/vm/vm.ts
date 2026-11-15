import type { JsonValue, SrcRef } from '@hoshigraph/script'
import { Immer } from 'immer'
import { RuntimeError } from '../diagnostics'
import { SeededRandom } from '../expr/random'
import { equal, isJsonValue } from '../expr/values'
import type { CommandReadContext, MountContext, ReadContext } from '../plugin/types'
import { noopSurfaces } from '../render/noop'
import { RUNTIME_VERSION } from '../version'
import {
  type CallbackSite,
  commandContext,
  duration,
  invokeCallback,
  json,
  own,
  readEnvironment,
} from './commands'
import { Execution, type ExecutionServices, parkedData, type UiCallback, waiting } from './core-ops'
import { blockEvent, type DeliveryContext, deliver, delivery, resolveEvent } from './events'
import { indexSites, instanceSite, siteAt } from './fibers'
import { type BacklogEntry, History } from './history'
import { handoff, holder } from './lock'
import { frameAt, locate } from './path'
import { validatePrompt } from './prompt'
import { type DueEvent, due, nextTick } from './queue'
import { readContext } from './read'
import { reconcilePersistent, reconcileState } from './reconcile'
import { resolveState } from './resolve'
import { type LoadResult, type SaveData, validateSave } from './save'
import {
  copy,
  deepFreeze,
  type GameState,
  type Input,
  initial,
  type JsonObject,
  type PersistentState,
  type Prompt,
  type PromptSite,
  type ReadonlyJson,
  type RuntimeDiagnostic,
  type VmLogEntry,
  type VmOperation,
  type VmOptions,
  type VmSnapshot,
  type Waiting,
} from './state'
import { Transaction } from './transaction'

export class Vm {
  private readonly immer: Immer
  private committed: VmSnapshot
  private version = 0
  /** Monotonic per VM; excludes commits that only change clock.tick (D167). */
  get revision(): number {
    this.assertAlive()
    return this.version
  }
  private stopped = false
  private failure: RuntimeDiagnostic | undefined
  private countTick = -1
  private steps = 0
  private callbacks = 0
  private readonly limit: number
  private readonly reads: Set<string>
  private readonly timeline: History
  private generation = 0
  private holderIndex = -1
  private preferences: JsonObject
  private disposed = false
  private readonly mounted = new Map<string, typeof noopSurfaces>()
  private unmounting: string | undefined
  private constructor(
    private readonly options: VmOptions,
    snapshot?: VmSnapshot,
  ) {
    this.limit = options.stepLimit === undefined ? 100_000 : options.stepLimit
    if (!Number.isSafeInteger(this.limit) || this.limit <= 0)
      throw new RangeError('stepLimit must be a positive safe integer')
    this.timeline = new History(options.rollback === undefined ? 200 : options.rollback)
    const settings = options.settings === undefined ? {} : options.settings
    if (
      settings === null ||
      typeof settings !== 'object' ||
      Array.isArray(settings) ||
      !isJsonValue(settings)
    )
      throw new RangeError('settings must be a JSON object')
    this.preferences = copy(settings)
    if (options.dev) deepFreeze(this.preferences)
    this.reads = new Set(options.read)
    this.immer = new Immer({ autoFreeze: options.dev ?? false })
    if (options.dev) {
      deepFreeze(options.data)
      deepFreeze(options.characters)
    }
    this.committed = snapshot ?? initial(options)
    if (options.dev) deepFreeze(this.committed)
    this.indexHolder()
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
  static load(options: VmOptions, save: ReadonlyJson<SaveData>): LoadResult {
    validateSave(save)
    if (save.game && options.game && save.game.id !== options.game.id)
      throw new RuntimeError('HS6040', { expected: options.game.id, actual: save.game.id })
    let migrated: { from: string; to: string } | null = null
    let data: SaveData = save
    if (
      options.migrate &&
      save.game &&
      options.game &&
      save.game.version !== options.game.version
    ) {
      migrated = { from: save.game.version, to: options.game.version }
      try {
        data = options.migrate(copy(save), save.game.version)
      } catch (error) {
        throw new RuntimeError('HS6021', {
          callback: 'migrate',
          message: error instanceof Error ? error.message : String(error),
        })
      }
      validateSave(data, 'migrate')
    }
    const reconciled = reconcileState(options, data.state, options.keepDeletedVars)
    const resolved = resolveState(options.program, reconciled.state)
    const persistent = reconcilePersistent(options)
    const report = {
      contentChanged:
        save.content && options.content
          ? !equal(save.content as unknown as JsonValue, options.content as unknown as JsonValue)
          : null,
      migrated,
      vars: reconciled.vars,
      persistent: { added: persistent.added },
      slices: reconciled.slices,
      issues: resolved.issues,
      restart: resolved.restart,
      discarded: resolved.discarded,
    }
    const build = (): Vm => {
      // Each restarted VM snapshots its options so it retains its own host callbacks.
      const vm = new Vm(
        { ...options },
        { state: resolved.state, persistent: copy(persistent.value) },
      )
      vm.version++
      vm.mount()
      if (!options.deferExecution) vm.settleHandoffs()
      vm.recordInteraction()
      return vm
    }
    return resolved.issues.length
      ? { kind: 'changed', report, ...(resolved.restartable ? { restart: build } : {}) }
      : { kind: 'resumed', vm: build(), report }
  }
  /** The state is shared: serialize it, do not mutate it. */
  save(): ReadonlyJson<SaveData> {
    this.assertNotCallback()
    return {
      format: 1,
      runtime: RUNTIME_VERSION,
      game: this.options.game ?? null,
      content: this.options.content ?? null,
      state: this.committed.state,
    }
  }
  isRead(id: string): boolean {
    this.assertAlive()
    return this.reads.has(id)
  }
  readIds(): readonly string[] {
    this.assertAlive()
    return [...this.reads]
  }
  get history(): { back: number; forward: number } {
    this.assertAlive()
    return this.timeline.counts(this.interaction())
  }
  backlog(): BacklogEntry[] {
    this.assertNotCallback()
    // Like departure capture, a broken prompt only hides its entry; reading history never throws.
    return this.timeline.backlog(this.interaction(), () => {
      try {
        return this.prompt()?.prompt ?? null
      } catch {
        return null
      }
    })
  }
  rollback(steps = 1): boolean {
    return this.restoreHistory('back', steps)
  }
  rollforward(): boolean {
    return this.restoreHistory('forward')
  }
  private indexHolder(): void {
    const state = this.committed.state
    const id = state.foreground.at(-1)
    // Re-index only when membership/order or lock ownership changes. Ordinary commits use the cached slot.
    if (state.fibers[this.holderIndex]?.id !== id)
      this.holderIndex = state.fibers.findIndex((f) => f.id === id)
  }
  private interaction(): string | undefined {
    const fiber = this.committed.state.fibers[this.holderIndex]
    const frame = fiber?.frames.at(-1)
    const act = frame?.path.at(-1)
    if (!frame || act?.wait?.kind !== 'park' || !act.instance) return undefined
    return own(this.options.commands, locate(this.options.program, frame).node.op)?.foreground
      ? act.instance
      : undefined
  }
  private recordInteraction(): void {
    this.timeline.record(this.committed.state, this.interaction())
  }
  private waitingUi(kind: UiCallback['kind']): UiCallback[] {
    const callbacks: UiCallback[] = []
    for (const fiber of this.committed.state.fibers)
      for (const frame of fiber.frames)
        for (const [i, act] of frame.path.entries())
          if (act.instance && waiting(act))
            callbacks.push({
              kind,
              site: { fiber, frame, act, node: locate(this.options.program, frame, i).node },
            })
    return kind === 'unmount' ? callbacks.reverse() : callbacks
  }
  private mount(): void {
    try {
      this.ui(this.waitingUi('mount'))
    } catch (error) {
      this.halt(error)
    }
  }
  private restoreHistory(direction: 'back' | 'forward', steps = 1): boolean {
    this.assertNotCallback()
    const tick = this.state.clock.tick
    const instance = this.interaction()
    if (
      !Number.isSafeInteger(steps) ||
      steps <= 0 ||
      this.timeline.counts(instance)[direction] < steps
    )
      return false
    this.ui(this.waitingUi('unmount'), true)
    for (const instance of this.mounted.keys()) this.release(instance)
    const state = this.timeline.move(direction, instance, steps)
    if (!state) return false
    this.stopped = false
    this.failure = undefined
    this.countTick = -1
    this.steps = 0
    this.committed = { state, persistent: this.committed.persistent }
    this.version++
    this.indexHolder()
    this.recordInteraction()
    this.generation++
    this.mount()
    this.settleHandoffs()
    this.operation(
      direction === 'back'
        ? { op: 'rollback', tick, ...(steps > 1 ? { steps } : {}) }
        : { op: 'rollforward', tick },
    )
    return true
  }
  get status(): 'running' | 'ended' | 'halted' {
    this.assertAlive()
    return this.stopped ? 'halted' : this.committed.state.ended ? 'ended' : 'running'
  }
  get diagnostic(): RuntimeDiagnostic | undefined {
    this.assertAlive()
    return this.failure
  }
  get state(): ReadonlyJson<GameState> {
    this.assertAlive()
    return this.committed.state
  }
  get persistent(): ReadonlyJson<PersistentState> {
    this.assertAlive()
    return this.committed.persistent
  }
  /** Internal/test accessor; persistence uses save(). */
  snapshot(): VmSnapshot {
    this.assertAlive()
    return this.committed
  }
  get settings(): ReadonlyJson<JsonObject> {
    this.assertAlive()
    return this.preferences
  }
  /** Earliest future timer or queue tick, without creating a transaction. */
  nextTick(): number | null {
    this.assertAlive()
    const tick = nextTick(this.committed.state, Infinity)
    return tick === Infinity ? null : tick
  }
  /** The holder's innermost committed activation, including non-prompt waits. */
  waiting(): Waiting | null {
    if (this.status !== 'running') return null
    const fiber = this.committed.state.fibers[this.holderIndex]
    const frame = fiber?.frames.at(-1)
    const site = fiber && this.currentSite(fiber)
    return {
      fiber: fiber?.id ?? '',
      label: frame?.label ?? '',
      node: site ? { id: site.node.id, op: site.node.op, src: { ...site.node.src } } : null,
      wait: site?.act.wait?.kind ?? null,
    }
  }
  /** Query the same foreground interaction point used by history. */
  prompt(): PromptSite | null {
    this.assertNotCallback()
    if (this.status !== 'running' || !this.interaction()) return null
    const site = this.currentSite() as CallbackSite
    const fn = own(this.options.commands, site.node.op)?.prompt
    const prompt = fn ? this.readCallback(site, 'prompt', (ctx, data) => fn(ctx, data)) : null
    validatePrompt(prompt, site.node.op)
    return {
      fiber: site.fiber.id,
      instance: site.act.instance as string,
      label: site.frame.label,
      node: { id: site.node.id, op: site.node.op },
      prompt: prompt == null ? null : copy(prompt),
    }
  }
  /** Emit from a currently waiting instance using the UI event resolution path. */
  emit(instance: string, name: string, ...args: JsonValue[]): Input | undefined {
    this.assertAlive()
    return this.uiEmit(instance, this.state.epoch, this.generation, name, args)
  }
  view<T>(
    instance: string,
    fn: (view: CommandReadContext & { readonly parked: ReadonlyJson<JsonValue> }) => T,
  ): T | undefined {
    this.assertNotCallback()
    const site = instanceSite(this.options, this.committed.state, instance)
    if (!site || !waiting(site.act)) return undefined
    return this.readCallback(site, 'view', (ctx, parked) => {
      Object.defineProperty(ctx, 'parked', {
        get: () => {
          void ctx.now
          return parked
        },
      })
      return fn(ctx as CommandReadContext & { readonly parked: ReadonlyJson<JsonValue> })
    })
  }
  read<T>(fn: (ctx: ReadContext) => T): T {
    this.assertNotCallback()
    const cap = readContext(
      this.committed,
      this.options.characters ?? {},
      this.preferences,
      (id) => this.isRead(id),
      this.options.dev ?? false,
      () => this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick }),
    )
    try {
      return invokeCallback('read', () => this.callback(() => fn(cap.ctx)))
    } finally {
      cap.close()
    }
  }
  input(input: Input): void {
    this.assertNotCallback()
    if (this.status !== 'running' && input?.kind !== 'setting') return
    const tick = this.state.clock.tick
    try {
      json(input, 'Input')
      if (input === null || typeof input !== 'object' || Array.isArray(input))
        throw new RuntimeError('HS6023', { name: 'Input object' })
    } catch (error) {
      this.halt(error)
      return
    }
    if (input.kind === 'setting') {
      try {
        if (
          typeof input.name !== 'string' ||
          !Object.hasOwn(input, 'value') ||
          Object.keys(input).some((k) => !['kind', 'name', 'value'].includes(k))
        )
          throw new RuntimeError('HS6023', { name: 'Setting input shape' })
        if (
          !Object.hasOwn(this.preferences, input.name) ||
          !equal(this.preferences[input.name] as JsonValue, input.value as JsonValue)
        )
          this.version++
        this.preferences = { ...this.preferences, [input.name]: copy(input.value as JsonValue) }
        if (this.options.dev) deepFreeze(this.preferences)
      } catch (error) {
        this.halt(error)
      }
    } else
      this.edit((tx) => {
        if (
          typeof input.kind !== 'string' ||
          (input.kind === 'event' &&
            (typeof input.target !== 'string' ||
              typeof input.name !== 'string' ||
              !Array.isArray(input.args)))
        )
          throw new RuntimeError('HS6023', { name: 'Event input shape' })
        tx.draft.state.queue.push({ tick, seq: ++tx.draft.state.seq, input: copy(input) })
      })
    this.operation({ op: 'input', tick, input: copy(input) })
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
    const tick = this.committed.state.clock.tick
    const end = tick + ticks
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
    this.operation({ op: 'advance', tick, to: end })
  }
  private operation(op: VmOperation): void {
    try {
      this.callback(() => this.options.host?.operation?.(op))
    } catch {
      /* Host sinks never determine logic. */
    }
  }
  private assertNotCallback(): void {
    this.assertAlive()
    if (this.callbacks) throw new RuntimeError('HS6034', {})
  }
  private assertAlive(): void {
    if (this.disposed) throw new RuntimeError('HS6051', {})
  }
  /** Release the old VM before loading a save or starting a replacement game. */
  dispose(): void {
    this.assertNotCallback()
    this.ui(this.waitingUi('unmount'), true)
    for (const instance of this.mounted.keys()) this.release(instance)
    this.disposed = true
    this.generation++
  }
  private callback<T>(fn: () => T): T {
    this.callbacks++
    try {
      return fn()
    } finally {
      this.callbacks--
    }
  }
  private uiEmit(
    instance: string,
    epoch: number,
    generation: number,
    name: string,
    args: JsonValue[],
  ): Input | undefined {
    try {
      const site = this.uiSite(instance, epoch, generation)
      json(args, 'Event arguments')
      const event = resolveEvent(this.options, site, name, args)
      if (this.status !== 'running') return undefined
      const input: Input = { kind: 'event', ...event }
      this.input(input)
      return input
    } catch (error) {
      if (this.options.dev) throw error
      this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick, id: instance })
    }
  }
  private uiSite(instance: string, epoch: number, generation: number): CallbackSite {
    this.assertNotCallback()
    const site = instanceSite(this.options, this.committed.state, instance)
    if (
      !site ||
      !this.mounted.has(instance) ||
      site.fiber.epoch !== this.committed.state.epoch ||
      epoch !== this.committed.state.epoch ||
      generation !== this.generation
    )
      throw new RuntimeError('HS6024', {})
    return site
  }
  private uiDispatch(
    instance: string,
    epoch: number,
    generation: number,
    input: Input,
    open: boolean,
  ): void {
    try {
      if (open) throw new RuntimeError('HS6025', {})
      this.uiSite(instance, epoch, generation)
      this.input(input)
    } catch (error) {
      if (this.options.dev) throw error
      this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick, id: instance })
    }
  }
  private mountSurfaces(site: CallbackSite): void {
    const instance = site.act.instance as string,
      generation = this.generation,
      epoch = this.committed.state.epoch
    const raw =
      this.callback(() =>
        this.options.host?.surfaces?.(
          {
            instance,
            node: { id: site.node.id, op: site.node.op },
          },
          () => this.committed.state.clock.tick,
        ),
      ) ?? noopSurfaces
    const call = (fn: () => void): void => {
      if (
        !this.disposed &&
        this.mounted.get(instance) === surfaces &&
        ((generation === this.generation && epoch === this.committed.state.epoch) ||
          this.unmounting === instance)
      ) {
        fn()
        return
      }
      if (this.options.dev) throw new RuntimeError('HS6024', {})
      this.log({ kind: 'stale-context', tick: this.committed.state.clock.tick, id: instance })
    }
    const surfaces: typeof noopSurfaces = Object.freeze({
      ui: Object.freeze<(typeof noopSurfaces)['ui']>({
        mount: (slot, projector) => call(() => raw.ui.mount(slot, projector)),
      }),
      stage: Object.freeze<(typeof noopSurfaces)['stage']>({
        motion: (key, name, args) => call(() => raw.stage.motion(key, name, args)),
      }),
      audio: Object.freeze<(typeof noopSurfaces)['audio']>({
        play: (channel, asset) => call(() => raw.audio.play(channel, asset)),
        stop: (channel) => call(() => raw.audio.stop(channel)),
      }),
    })
    this.mounted.set(instance, surfaces)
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
    const generation = this.generation
    return {
      isRead: (id) => this.isRead(id),
      settings: () => this.preferences,
      options: this.options,
      immer: this.immer,
      count: () => this.count(),
      callback: (fn) => this.callback(fn),
      uiEmit: (instance, epoch, name, args) => this.uiEmit(instance, epoch, generation, name, args),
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
  private edit(fn: (tx: Transaction) => void, site?: CallbackSite, after?: () => void): boolean {
    let tx: Transaction | undefined
    try {
      tx = new Transaction(this.immer, this.committed, this.options.dev ?? false)
      fn(tx)
      const previous = this.committed
      this.committed = tx.commit()
      if (
        previous.persistent !== this.committed.persistent ||
        (Object.keys(this.committed.state) as (keyof GameState)[]).some(
          (key) => key !== 'clock' && previous.state[key] !== this.committed.state[key],
        )
      )
        this.version++
      this.indexHolder()
      after?.()
      this.recordInteraction()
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
    // Capture from committed state before any wake/event/cancel callback or transaction.
    // A broken observational prompt must never prevent the actual operation.
    let prompt: Prompt | null = null
    if (fiberId === this.committed.state.foreground.at(-1) && this.options.rollback !== 0) {
      try {
        prompt = this.prompt()?.prompt ?? null
      } catch {
        /* Backlog capture is best effort. */
      }
    }
    let execution: Execution | undefined
    const ok = this.edit(
      (tx) => {
        const draftFiber = tx.draft.state.fibers.find((f) => f.id === fiberId)
        if (!draftFiber) return
        execution = new Execution(this.services(), tx, draftFiber)
        fn(execution)
      },
      site,
      () => {
        if (!execution) return
        for (const id of execution.reads) this.reads.add(id)
        for (const { instance, exit } of execution.departures)
          this.timeline.departure(instance, exit, prompt)
      },
    )
    if (!ok || !execution) return
    for (const effect of execution.effects) {
      try {
        this.callback(() => this.options.host?.effect?.(effect))
      } catch {
        /* Observational only. */
      }
    }
    for (const entry of execution.diagnostics) this.log(entry)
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
          (id) => this.isRead(id),
          () => this.preferences,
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
  private readCallback<T>(
    site: CallbackSite,
    kind: string,
    fn: (ctx: CommandReadContext, data: JsonValue) => T,
  ): T {
    const tx = new Transaction(this.immer, this.committed, this.options.dev ?? false)
    let ctx: ReturnType<typeof commandContext> | undefined
    try {
      const execution = new Execution(this.services(), tx, site.fiber)
      ctx = commandContext(execution.contextServices(site), false, true)
      let open = true
      if (kind === 'mount' || kind === 'unmount') {
        const instance = site.act.instance as string,
          epoch = this.committed.state.epoch,
          generation = this.generation
        Object.assign(ctx.ctx, this.mounted.get(instance) ?? noopSurfaces, {
          dispatch: (input: Input) => this.uiDispatch(instance, epoch, generation, input, open),
          emit: (name: string, ...args: JsonValue[]) => {
            if (open) {
              if (this.options.dev) throw new RuntimeError('HS6025', {})
              this.log({
                kind: 'stale-context',
                tick: this.committed.state.clock.tick,
                id: instance,
              })
              return
            }
            this.uiEmit(instance, epoch, generation, name, args)
          },
        })
      }
      try {
        return execution.invoke(kind, () =>
          fn(ctx?.ctx as CommandReadContext, tx.view(parkedData(site.act))),
        )
      } finally {
        open = false
      }
    } finally {
      ctx?.close()
      tx.discard()
    }
  }
  private ui(callbacks: UiCallback[], restoring = false): void {
    let failed = false
    for (const entry of callbacks) {
      const fn = own(this.options.commands, entry.site.node.op)?.[entry.kind]
      const instance = entry.site.act.instance as string
      try {
        if (failed) continue
        this.unmounting = entry.kind === 'unmount' ? instance : undefined
        if (entry.kind === 'mount') {
          this.mountSurfaces(entry.site)
        }
        if (fn) {
          this.count()
          this.readCallback(entry.site, entry.kind, (ctx, data) => fn(ctx as MountContext, data))
        }
      } catch (error) {
        failed = true
        if (restoring)
          this.log({
            kind: 'unmount-failed',
            tick: this.committed.state.clock.tick,
            id: entry.site.act.instance,
          })
        else this.halt(error, entry.site, entry.kind)
        if (!restoring) return
      } finally {
        this.unmounting = undefined
        if (entry.kind === 'unmount') {
          this.release(instance)
        }
      }
    }
  }
  private release(instance: string): void {
    this.mounted.delete(instance)
    try {
      this.callback(() => this.options.host?.release?.(instance))
    } catch {
      this.log({ kind: 'unmount-failed', tick: this.committed.state.clock.tick, id: instance })
    }
  }
}
