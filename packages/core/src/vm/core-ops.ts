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
  own,
  safeWrite,
  synchronous,
} from './commands'
import { activation, container, frameAt, isParallel, locate } from './path'
import {
  type Activation,
  copy,
  type EffectRecord,
  type Fiber,
  type Frame,
  type JsonObject,
  type Slot,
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
  stale(): void
}
export function waiting(act: Activation): boolean {
  return act.wait?.kind === 'park' || act.wait?.kind === 'child'
}
export function parkedData(act: Activation): JsonValue {
  return act.wait && 'data' in act.wait ? (act.wait.data ?? null) : null
}

/** Executes exactly one node/wake; cancellation callbacks join its transaction. */
export class Execution {
  readonly ui: UiCallback[] = []
  readonly effects: EffectRecord[] = []
  constructor(
    readonly services: ExecutionServices,
    readonly tx: Transaction,
    readonly fiber: Fiber,
  ) {}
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
    return {
      allow,
      random: this.tx.random,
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
      tx: this.tx,
      site,
      env: (allow) => this.env(site, allow),
      effect: (record) => this.effects.push(record),
    }
  }
  invoke<T>(callback: string, fn: () => T): T {
    try {
      const result = fn()
      synchronous(result, callback)
      return result
    } catch (error) {
      if (error instanceof RuntimeError) throw error
      throw new RuntimeError('HS6021', {
        callback,
        message: error instanceof Error ? error.message : String(error),
      })
    }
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
    const next = list[list.indexOf(node) + 1]
    frame.path.pop()
    if (next) frame.path.push(activation(next))
    else if (!frame.path.length) this.returnFrame()
  }
  returnFrame(): void {
    if (this.fiber.frames.length === 1) throw new RuntimeError('HS6030', {})
    this.fiber.frames.pop()
    this.finish(this.site)
  }
  enter(site: CallbackSite, slot: Slot, data?: JsonValue): void {
    const list = container(site.node, slot)
    const mounted = waiting(site.act)
    site.act.wait = { kind: 'child', slot, ...(data === undefined ? {} : { data }) }
    if (site.act.instance && !mounted) this.scheduleUi('mount', site)
    if ('item' in slot) {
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
    this.applyOutcome(site, outcome)
  }
  applyOutcome(site: CallbackSite, outcome: Outcome): void {
    switch (outcome.kind) {
      case 'done':
        this.finish(site, outcome.value, true)
        return
      case 'park': {
        const mounted = waiting(site.act)
        site.act.wait = {
          kind: 'park',
          data: outcome.data,
          ...(outcome.foreground ? { foreground: true } : {}),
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
      this.removeTimers(act)
    }
    frame.path.splice(from)
  }
  cancelAll(reason: CancelReason): void {
    for (const frame of [...this.fiber.frames].reverse()) this.cancel(frame, 0, reason)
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
          this.cancelAll('reset')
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
              holdsForeground: true,
            },
          ]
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
        this.cancelAll('end')
        const state = this.tx.draft.state
        state.ended = { ending }
        state.fibers = []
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
        this.finish(this.site, result, true)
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
