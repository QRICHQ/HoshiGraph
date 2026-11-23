import type { JsonValue } from '@hoshigraph/script'
import type { Immer } from 'immer'
import { RuntimeError } from '../diagnostics'
import { assignPath, resolveTarget } from '../expr/assign'
import { binary, type EvalEnv, evaluate, evaluateCallStatement } from '../expr/evaluate'
import { equal, member, truthy } from '../expr/values'
import type { CancelReason, Outcome, Signal } from '../plugin/types'
import {
  type CallbackSite,
  type ContextServices,
  capability,
  commandContext,
  duration,
  invokeCallback,
  own,
  safeWrite,
} from './commands'
import { inert, instanceSite, removeFiber, waiting } from './fibers'
import type { Departure } from './history'
import { main } from './lock'
import { activation, container, frameAt, isParallel, locate, nodeIndex } from './path'
import {
  type Activation,
  copy,
  type EffectRecord,
  type Fiber,
  type Frame,
  type JsonObject,
  type Slot,
  type VmLogEntry,
  type VmOptions,
} from './state'
import type { Transaction } from './transaction'
import { condition, value } from './values'

export interface UiCallback {
  kind: 'mount' | 'unmount'
  site: CallbackSite
}
export interface ExecutionServices {
  options: VmOptions
  immer: Immer
  count(): void
  isRead(id: string): boolean
  settings(): JsonObject
  stale(): void
  callback<T>(fn: () => T): T
  uiEmit(instance: string, epoch: number, name: string, args: JsonValue[]): void
}
export { waiting } from './fibers'
export function parkedData(act: Activation): JsonValue {
  return act.wait && 'data' in act.wait ? (act.wait.data ?? null) : null
}

/** Executes exactly one node/wake; cancellation callbacks join its transaction. */
export class Execution {
  readonly ui: UiCallback[]
  readonly effects: EffectRecord[]
  readonly diagnostics: VmLogEntry[]
  readonly reads: Set<string>
  readonly departures: { instance: string; exit: Departure }[]
  constructor(
    readonly services: ExecutionServices,
    readonly tx: Transaction,
    readonly fiber: Fiber,
    shared?: {
      ui: UiCallback[]
      effects: EffectRecord[]
      diagnostics: VmLogEntry[]
      reads: Set<string>
      departures: { instance: string; exit: Departure }[]
    },
  ) {
    this.ui = shared?.ui ?? []
    this.effects = shared?.effects ?? []
    this.diagnostics = shared?.diagnostics ?? []
    this.reads = shared?.reads ?? new Set()
    this.departures = shared?.departures ?? []
  }
  on(fiber: Fiber): Execution {
    return fiber === this.fiber ? this : new Execution(this.services, this.tx, fiber, this)
  }
  get frame(): Frame {
    return this.fiber.frames.at(-1) as Frame
  }
  get site(): CallbackSite {
    const frame = this.frame
    return {
      frame,
      fiber: this.fiber,
      act: frame.path.at(-1) as Activation,
      node: locate(this.services.options.program, frame).node,
    }
  }
  env(site: CallbackSite, allow: 'read' | 'random'): EvalEnv {
    const tx = this.tx
    return {
      allow,
      seed: this.tx.draft.state.rng.seed,
      get random() {
        return allow === 'random' ? tx.random : undefined
      },
      read: (scope, name) => {
        const values =
          scope === 'state'
            ? this.tx.draft.state.vars
            : scope === 'persistent'
              ? this.tx.draft.persistent.vars
              : scope === 'local'
                ? site.frame.locals
                : (this.services.options.data ?? {})
        return this.tx.view(own(values, name) ?? null)
      },
      fn: (name) => {
        const def = own(this.services.options.functions ?? {}, name)
        if (!def) return undefined
        return {
          ...def,
          effect: def.effect ?? 'read',
          call: (args) => {
            const cap = capability(this.contextServices(site), def.effect ?? 'read')
            try {
              return this.invoke('function', () => def.call(cap.ctx, ...args))
            } finally {
              cap.close()
            }
          },
        }
      },
    }
  }
  contextServices(site: CallbackSite): ContextServices {
    return {
      ...this.services,
      isRead: (id) => this.reads.has(id) || this.services.isRead(id),
      tx: this.tx,
      site,
      env: (allow) => this.env(site, allow),
      effect: (record) => this.effects.push(record),
      diagnostic: (entry) => this.diagnostics.push(entry),
    }
  }
  invoke<T>(callback: string, fn: () => T): T {
    return invokeCallback(callback, () => this.services.callback(fn))
  }
  scheduleUi(kind: UiCallback['kind'], site: CallbackSite): void {
    this.ui.push({
      kind,
      site: copy({
        ...site,
        act: this.tx.view(site.act),
        frame: this.tx.view(site.frame),
        fiber: this.tx.view(site.fiber),
      }),
    })
  }
  timer(at: number, instance?: string): void {
    duration(at)
    const state = this.tx.draft.state
    state.timers.push({
      id: `t${++state.seq}`,
      fiber: this.fiber.id,
      at,
      ...(instance ? { instance } : {}),
    })
  }
  depart(act: Activation, exit: Departure): void {
    if (
      act.instance &&
      act.wait?.kind === 'park' &&
      this.tx.draft.state.foreground.at(-1) === this.fiber.id
    )
      this.departures.push({ instance: act.instance, exit: copy(this.tx.plain(exit)) })
  }
  removeTimers(act: Activation): void {
    this.tx.draft.state.timers = this.tx.draft.state.timers.filter(
      (t) =>
        t.fiber !== this.fiber.id ||
        (act.instance ? t.instance !== act.instance : t.instance !== undefined),
    )
  }
  delay(site: CallbackSite, until: number): boolean {
    if (until <= this.tx.draft.state.clock.tick) return false
    site.act.wait = { kind: 'delay' }
    this.timer(until)
    return true
  }
  finish(site: CallbackSite, result: JsonValue = null, effectWait = false): void {
    const wasWaiting = waiting(site.act)
    if (wasWaiting && site.act.instance) this.scheduleUi('unmount', site)
    this.removeTimers(site.act)
    if (this.fiber.kind === 'background') {
      removeFiber(this.tx.draft.state, this.fiber)
      return
    }
    if (site.node.result) site.frame.locals = safeWrite(site.frame.locals, site.node.result, result)
    if (
      effectWait &&
      !this.inParallel() &&
      (site.node.wait ?? own(this.services.options.commands, site.node.op)?.waits ?? false)
    ) {
      if (this.delay(site, site.act.effectsUntil ?? 0)) return
    }
    this.next(site.frame)
  }
  inParallel(except?: Activation): boolean {
    return this.fiber.frames.some((frame) =>
      frame.path.some(
        (act, i) => act !== except && isParallel(this.services.options.program, frame, i),
      ),
    )
  }
  next(frame: Frame): void {
    const { node, list } = locate(this.services.options.program, frame)
    const next = list[(nodeIndex(list).get(node.id)?.index ?? -1) + 1]
    frame.path.pop()
    if (next) frame.path.push(activation(next))
    else if (!frame.path.length) this.returnFrame()
  }
  returnFrame(): void {
    if (this.fiber.frames.length === 1) {
      if (this.services.options.entry !== '_title' || this.fiber.kind !== 'main')
        throw new RuntimeError('HS6030', {})
      this.cancelGlobal('end')
      const state = this.tx.draft.state
      state.ended = { ending: null }
      state.fibers = []
      state.foreground = []
      state.timers = []
      state.queue = []
      return
    }
    this.fiber.frames.pop()
    this.finish(this.site)
  }
  enter(site: CallbackSite, slot: Slot, data?: JsonValue): void {
    const list = container(site.node, slot)
    const mounted = waiting(site.act)
    site.act.wait = { kind: 'child', slot, ...(data === undefined ? {} : { data }) }
    if (site.act.instance && !mounted) this.scheduleUi('mount', site)
    if ('item' in slot) {
      this.reads.add(slot.item)
      const item = site.node.items?.find((i) => i.id === slot.item)
      if (item?.mods?.some((m) => m.name === 'once')) {
        const blocks = this.tx.draft.state.blocks
        this.tx.draft.state.blocks = {
          ...blocks,
          [item.id]: { ...own(blocks, item.id), once: true },
        }
      }
    }
    if (list[0]) site.frame.path.push(activation(list[0]))
  }
  plugin(site: CallbackSite, signal?: Signal): void {
    const definition = own(this.services.options.commands, site.node.op)
    if (!definition) throw new RuntimeError('HS6019', { op: site.node.op })
    if (!signal) {
      if (!condition(site.node.mods, this.env(site, 'read'))) {
        this.next(site.frame)
        return
      }
      site.act.instance = `i${++this.tx.draft.state.seq}`
    }
    if (signal) {
      if (signal.kind === 'input' || signal.kind === 'timer') this.depart(site.act, signal)
      this.removeTimers(site.act)
    }
    const ctx = commandContext(this.contextServices(site), !signal, false)
    let outcome: Outcome
    try {
      outcome = ctx.outcome(
        this.invoke(signal ? 'wake' : 'run', () =>
          signal
            ? definition.wake?.(ctx.ctx, this.tx.view(parkedData(site.act)), signal)
            : definition.run?.(ctx.ctx),
        ),
      )
    } finally {
      ctx.close()
    }
    if (
      (outcome.kind === 'detach' && signal) ||
      (this.fiber.kind === 'background' && outcome.kind !== 'park' && outcome.kind !== 'done')
    )
      throw new RuntimeError('HS6037', {})
    this.applyOutcome(site, outcome)
  }
  applyOutcome(site: CallbackSite, outcome: Outcome): void {
    switch (outcome.kind) {
      case 'detach': {
        const state = this.tx.draft.state
        const moved = copy(this.tx.view(site.act))
        moved.wait = { kind: 'park', data: outcome.data }
        const frame: Frame = {
          label: site.frame.label,
          locals: copy(this.tx.view(site.frame.locals)),
          path: [...site.frame.path.slice(0, -1).map(inert), moved],
        }
        const fiber: Fiber = {
          id: `f${++state.seq}`,
          kind: 'background',
          epoch: state.epoch,
          frames: [frame],
          effectsUntil: 0,
        }
        state.fibers.push(fiber)
        const detached = this.on(fiber)
        if (outcome.wakeAfter !== undefined)
          detached.timer(state.clock.tick + outcome.wakeAfter, moved.instance)
        detached.scheduleUi('mount', { ...site, act: moved, frame, fiber })
        // The originating activation finishes without owning the moved instance.
        delete site.act.instance
        delete site.act.args
        this.finish(site, null, true)
        return
      }
      case 'done':
        if (own(this.services.options.commands, site.node.op)?.foreground)
          this.reads.add(site.node.id)
        this.finish(site, outcome.value, true)
        return
      case 'park': {
        const mounted = waiting(site.act)
        site.act.wait = {
          kind: 'park',
          data: outcome.data,
        }
        if (outcome.wakeAfter !== undefined)
          this.timer(this.tx.draft.state.clock.tick + outcome.wakeAfter, site.act.instance)
        if (!mounted) this.scheduleUi('mount', site)
        return
      }
      case 'body':
        if (!site.node.body) throw new RuntimeError('HS6031', { kind: 'body' })
        this.enter(site, { body: true }, outcome.data)
        return
      case 'item':
        if (!site.node.items?.some((i) => i.id === outcome.id))
          throw new RuntimeError('HS6031', { kind: `item ${outcome.id}` })
        this.enter(site, { item: outcome.id }, outcome.data)
        return
    }
  }
  cancel(frame: Frame, from: number, reason: CancelReason): void {
    for (let i = frame.path.length - 1; i >= from; i--) {
      const act = frame.path[i] as Activation
      const node = locate(this.services.options.program, frame, i).node
      const site = { node, act, frame, fiber: this.fiber }
      if (act.instance && waiting(act)) {
        this.depart(act, { kind: 'cancel' })
        const fn = own(this.services.options.commands, node.op)?.cancel
        if (fn) {
          this.services.count()
          const ctx = commandContext(this.contextServices(site), false, false)
          try {
            this.invoke('cancel', () => fn(ctx.ctx, this.tx.view(parkedData(act)), reason))
          } finally {
            ctx.close()
          }
        }
        this.scheduleUi('unmount', site)
      }
      if (act.instance || act.wait?.kind === 'delay') this.removeTimers(act)
    }
    frame.path.splice(from)
  }
  cancelAll(reason: CancelReason): void {
    for (const frame of [...this.fiber.frames].reverse()) this.cancel(frame, 0, reason)
  }
  cancelGlobal(reason: CancelReason): void {
    for (const fiber of [...this.tx.draft.state.fibers].reverse()) this.on(fiber).cancelAll(reason)
  }
  handlerTargetDepth(): number {
    if (!this.fiber.handler || this.fiber.frames.length !== 1) return -1
    return this.frame.path.findIndex(
      (act) =>
        !act.instance &&
        act.wait?.kind === 'child' &&
        'handler' in act.wait.slot &&
        act.wait.slot.handler === this.fiber.handler?.id,
    )
  }
  completeHandler(result?: JsonValue): void {
    const handler = this.fiber.handler
    if (!handler) throw new RuntimeError('HS6020', { detail: 'Missing handler metadata' })
    const state = this.tx.draft.state
    const target = instanceSite(this.services.options, state, handler.target)
    removeFiber(state, this.fiber)
    if (!target) return
    const execution = this.on(target.fiber)
    if (result !== undefined) execution.finish(target, result)
    else
      execution.plugin(target, {
        kind: 'handled',
        event: handler.event.name,
        args: copy(this.tx.view(handler.event.args)),
        handler: handler.id,
      })
  }
  target(site: CallbackSite): string {
    const target = this.arg(site, 'target')
    if (typeof target !== 'string' || !Object.hasOwn(this.services.options.program.labels, target))
      throw new RuntimeError('HS6018', { label: String(target) })
    return target
  }
  arg(site: CallbackSite, name: string, fallback: JsonValue = null): JsonValue {
    const ir = own(site.node.args, name)
    return ir ? value(ir, this.env(site, 'random')) : fallback
  }
  parameters(label: string, args: JsonValue[]): JsonObject {
    const params = this.services.options.program.labels[label]?.params ?? []
    if (params.length !== args.length)
      throw new RuntimeError('HS6028', { label, expected: params.length, actual: args.length })
    return Object.fromEntries(params.map((name, i) => [name, args[i] as JsonValue]))
  }
  loop(site: CallbackSite, advance: boolean): void {
    const loop = site.act.loop
    if (!loop) throw new RuntimeError('HS6020', { detail: 'Missing loop state' })
    if (advance) loop.index++
    if (loop.index >= loop.items.length) {
      this.finish(site)
      return
    }
    site.frame.locals = safeWrite(
      site.frame.locals,
      String(this.arg(site, 'variable')),
      loop.items[loop.index] as JsonValue,
    )
    this.enter(site, { body: true })
  }
  run(signal?: Signal): void {
    this.services.count()
    if (!this.frame.path.length) {
      this.returnFrame()
      return
    }
    const site = this.site
    if (this.handlerTargetDepth() === site.frame.path.length - 1) {
      this.completeHandler()
      return
    }
    if (site.act.wait?.kind === 'child' && 'handler' in site.act.wait.slot && site.act.wait.event) {
      const { event, slot } = site.act.wait
      signal = {
        kind: 'handled',
        event: event.name,
        args: copy(this.tx.view(event.args)),
        handler: slot.handler,
      }
    }
    if (!site.node.op.startsWith('core.')) {
      this.plugin(site, signal)
      return
    }
    if (site.act.wait?.kind === 'child') {
      if (site.node.op === 'core.for') this.loop(site, true)
      else if (site.node.op === 'core.parallel') {
        const end = typeof site.act.wait.data === 'number' ? site.act.wait.data : 0
        if (this.inParallel(site.act) || !this.delay(site, end)) this.finish(site)
      } else this.finish(site)
      return
    }
    switch (site.node.op) {
      case 'core.set': {
        const target = site.node.args.target
        const rhs = site.node.args.value
        if (!rhs || !('expr' in rhs))
          throw new RuntimeError('HS6020', { detail: 'Set requires expression value' })
        const env = this.env(site, 'random')
        if (!target) evaluateCallStatement(rhs.expr, env)
        else {
          if (!('expr' in target))
            throw new RuntimeError('HS6020', { detail: 'Set requires expression target' })
          const resolved = resolveTarget(target.expr, env)
          const holder = resolved.scope === 'state' ? this.tx.draft.state : this.tx.draft.persistent
          const root = own(holder.vars, resolved.name) ?? null
          const operator = this.arg(site, 'operator')
          const previous =
            operator === '='
              ? null
              : resolved.path.reduce<JsonValue>((v, key) => member(v, key), root)
          const evaluated = evaluate(rhs.expr, env)
          const assigned =
            operator === '='
              ? evaluated
              : binary(String(operator).slice(0, -1), previous, evaluated)
          holder.vars = safeWrite(
            holder.vars,
            resolved.name,
            assignPath(root, resolved.path, assigned),
          )
        }
        this.finish(site)
        return
      }
      case 'core.if': {
        const branch = site.node.branches?.find(
          (b) => !b.cond || truthy(evaluate(b.cond, this.env(site, 'random'))),
        )
        if (branch) this.enter(site, { branch: branch.id })
        else this.finish(site)
        return
      }
      case 'core.match': {
        const matched = this.arg(site, 'value')
        const item = site.node.items?.find(
          (i) =>
            ('wildcard' in i.label || equal(value(i.label, this.env(site, 'random')), matched)) &&
            condition(i.mods, this.env(site, 'read')),
        )
        if (item) this.enter(site, { item: item.id })
        else this.finish(site)
        return
      }
      case 'core.for': {
        const items = this.arg(site, 'iterable')
        if (!Array.isArray(items)) throw new RuntimeError('HS6029', {})
        site.act.loop = { items: copy(this.tx.view(items)), index: 0 }
        this.loop(site, false)
        return
      }
      case 'core.break':
      case 'core.continue': {
        const depth = site.frame.path.findLastIndex(
          (_, i) => locate(this.services.options.program, site.frame, i).node.op === 'core.for',
        )
        if (this.handlerTargetDepth() >= 0 && depth <= this.handlerTargetDepth())
          throw new RuntimeError('HS6038', {})
        if (depth < 0) throw new RuntimeError('HS6020', { detail: 'Loop control outside a for' })
        this.cancel(site.frame, depth + 1, 'break')
        if (site.node.op === 'core.break') this.finish(this.site)
        else this.loop(this.site, true)
        return
      }
      case 'core.jump': {
        const target = this.target(site)
        const locals = this.parameters(target, [])
        const reset = site.node.mods?.some((m) => m.name === 'reset')
        if (reset) {
          this.cancelGlobal('reset')
          const state = this.tx.draft.state
          state.epoch++
          state.timers = []
          state.queue = []
          state.fibers = [
            {
              id: `f${++state.seq}`,
              kind: 'main',
              epoch: state.epoch,
              frames: [frameAt(this.services.options.program, target, locals)],
              effectsUntil: 0,
            },
          ]
          state.foreground = state.fibers.map((f) => f.id)
        } else if (this.fiber.kind === 'handler' && this.fiber.frames.length === 1) {
          const state = this.tx.draft.state
          for (const id of [...state.foreground].reverse()) {
            const fiber = state.fibers.find((f) => f.id === id)
            if (fiber?.kind === 'handler') {
              this.on(fiber).cancelAll('jump')
              removeFiber(state, fiber)
            }
          }
          const primary = main(state)
          if (!primary) throw new RuntimeError('HS6020', { detail: 'Missing main fiber' })
          state.foreground = [primary.id]
          const execution = this.on(primary)
          execution.cancel(execution.frame, 0, 'jump')
          Object.assign(execution.frame, frameAt(this.services.options.program, target, locals))
        } else {
          this.cancel(site.frame, 0, 'jump')
          Object.assign(site.frame, frameAt(this.services.options.program, target, locals))
        }
        return
      }
      case 'core.call': {
        const target = this.target(site)
        const args = this.arg(site, 'args', [])
        if (!Array.isArray(args))
          throw new RuntimeError('HS6020', { detail: 'Call args must be a list' })
        const locals = this.parameters(target, args)
        site.act.wait = { kind: 'call' }
        this.fiber.frames.push(frameAt(this.services.options.program, target, locals))
        return
      }
      case 'core.end': {
        const ending = this.arg(site, 'ending')
        if (ending !== null && typeof ending !== 'string')
          throw new RuntimeError('HS6020', { detail: 'Ending must be a string' })
        this.cancelGlobal('end')
        const state = this.tx.draft.state
        state.ended = { ending }
        state.fibers = []
        state.foreground = []
        state.timers = []
        state.queue = []
        return
      }
      case 'core.resolve': {
        const result = this.arg(site, 'value')
        const depth = site.frame.path.findLastIndex((_, i) => {
          const schema = own(
            this.services.options.commands,
            locate(this.services.options.program, site.frame, i).node.op,
          )
          return (
            schema &&
            ((schema.body !== undefined && schema.body !== 'none') || schema.items || schema.events)
          )
        })
        if (depth < 0)
          throw new RuntimeError('HS6020', { detail: 'Resolve outside a plugin block' })
        this.cancel(site.frame, depth + 1, 'resolve')
        if (depth === this.handlerTargetDepth()) this.completeHandler(result)
        else this.finish(this.site, result, true)
        return
      }
      case 'core.wait': {
        const ms = own(site.node.args, 'duration') ? this.arg(site, 'duration') : null
        if (ms !== null) {
          if (typeof ms !== 'number') throw new RuntimeError('HS6027', {})
          duration(ms)
        }
        const end = ms === null ? this.fiber.effectsUntil : this.tx.draft.state.clock.tick + ms
        duration(end)
        if (!this.delay(site, end)) this.finish(site)
        return
      }
      case 'core.parallel':
        this.enter(site, { body: true }, this.tx.draft.state.clock.tick)
        return
      default:
        throw new RuntimeError('HS6019', { op: site.node.op })
    }
  }
}
