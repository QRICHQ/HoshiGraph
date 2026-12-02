import type { IRNode, JsonValue } from '@hoshigraph/script'
import type { Immer } from 'immer'
import { RuntimeError } from '../diagnostics'
import { assignPath } from '../expr/assign'
import type { EvalEnv } from '../expr/evaluate'
import type { Random } from '../expr/random'
import { actingPlugin } from '../plugin/acting'
import type { CommandContext, FunctionContext, Outcome } from '../plugin/types'
import { validateJson } from '../validate'
import { resolveEvent } from './events'
import { isParallel } from './path'
import type {
  Activation,
  EffectRecord,
  Fiber,
  Frame,
  JsonObject,
  VmLogEntry,
  VmOptions,
  VmSnapshot,
} from './state'
import { copy } from './state'
import type { Transaction } from './transaction'
import { argumentsFor, handlersFor, itemsFor } from './values'

export function own<T>(map: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined
}
export function json(value: unknown, name: string): asserts value is JsonValue {
  validateJson(value, () => {
    throw new RuntimeError('HS6023', { name })
  })
}
export function duration(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RuntimeError('HS6027', {})
}
export function synchronous(result: unknown, callback: string): void {
  if (
    result !== null &&
    (typeof result === 'object' || typeof result === 'function') &&
    'then' in result &&
    typeof result.then === 'function'
  ) {
    void Promise.resolve(result).catch(() => {})
    throw new RuntimeError('HS6033', { callback })
  }
}
export function invokeCallback<T>(callback: string, fn: () => T): T {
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
export function safeWrite(map: JsonObject, name: string, value: JsonValue): JsonObject {
  return assignPath(map, [name], value) as JsonObject
}
export interface CallbackSite {
  node: IRNode
  act: Activation
  frame: Frame
  fiber: Fiber
}
export interface ContextServices {
  options: VmOptions
  immer: Immer
  tx: Transaction
  site: CallbackSite
  env(allow: 'read' | 'random'): EvalEnv
  effect(record: EffectRecord): void
  diagnostic(entry: VmLogEntry): void
  isRead(id: string): boolean
  settings(): JsonObject
  stale(): void
  uiEmit(instance: string, epoch: number, name: string, args: JsonValue[]): void
}
/** Read-only matching against committed state: no Immer draft or random cursor. */
export function readEnvironment(
  options: VmOptions,
  snapshot: VmSnapshot,
  site: CallbackSite,
  callback: <T>(fn: () => T) => T,
  stale: () => void,
  isRead: (id: string) => boolean,
  settings: () => JsonObject,
): EvalEnv {
  const { state, persistent } = snapshot
  return {
    allow: 'read',
    seed: state.rng.seed,
    read: (scope, name) =>
      own(
        scope === 'state'
          ? state.vars
          : scope === 'persistent'
            ? persistent.vars
            : scope === 'local'
              ? site.frame.locals
              : (options.data ?? {}),
        name,
      ) ?? null,
    fn: (name) => {
      const def = own(options.functions ?? {}, name)
      if (!def) return undefined
      return {
        ...def,
        effect: def.effect ?? 'read',
        call: (args) => {
          let active = true
          const check = (): boolean => {
            if (active) return true
            if (options.dev) throw new RuntimeError('HS6024', {})
            stale()
            return false
          }
          const denied = (): undefined => {
            if (check()) throw new RuntimeError('HS6025', {})
            return undefined
          }
          const ctx = {
            isRead(id: string) {
              return check() ? isRead(id) : false
            },
            get vars() {
              return check() ? state.vars : undefined
            },
            get persistent() {
              return check() ? persistent.vars : undefined
            },
            get block() {
              return check() ? (own(state.blocks, site.node.id)?.state ?? null) : undefined
            },
            get characters() {
              return check() ? (options.characters ?? {}) : undefined
            },
            get settings() {
              return check() ? settings() : undefined
            },
            get now() {
              return check() ? state.clock.tick : undefined
            },
            slice(name: string) {
              return check() ? (own(state.slices, name) ?? null) : undefined
            },
            get random() {
              return denied()
            },
            update: denied,
          } as unknown as FunctionContext
          try {
            return invokeCallback('function', () => callback(() => def.call(ctx, ...args)))
          } finally {
            active = false
          }
        },
      }
    },
  }
}
/** A capability lives for exactly one callback, not for the whole transaction. */
export function capability(
  services: ContextServices,
  mode: 'read' | 'random' | 'write',
): { ctx: FunctionContext; close(): void; check(): boolean } {
  let active = true
  const { tx, site, options } = services
  const check = (): boolean => {
    if (active) return true
    if (options.dev) throw new RuntimeError('HS6024', {})
    services.stale()
    return false
  }
  const writable = (): boolean => {
    if (!check()) return false
    if (mode !== 'write') throw new RuntimeError('HS6025', {})
    return true
  }
  let random: Random | undefined
  function guardRandom(cursor: Random): Random {
    const use = <T>(fn: () => T): T => (check() ? fn() : (undefined as T))
    return {
      next: () => use(() => cursor.next()),
      int: (a, b) => use(() => cursor.int(a, b)),
      pick: (list) => use(() => cursor.pick(list)),
      shuffle: (list) => use(() => cursor.shuffle(list)),
      sample: (list, n) => use(() => cursor.sample(list, n)),
      weighted: (list, weights) => use(() => cursor.weighted(list, weights)),
      stream: (name, key) => use(() => guardRandom(cursor.stream(name, key))),
    }
  }
  const ctx = {
    isRead(id: string) {
      return check() ? services.isRead(id) : false
    },
    get vars() {
      return check() ? tx.view(tx.draft.state.vars) : undefined
    },
    get persistent() {
      return check() ? tx.view(tx.draft.persistent.vars) : undefined
    },
    get block() {
      return check() ? tx.view(own(tx.draft.state.blocks, site.node.id)?.state ?? null) : undefined
    },
    get characters() {
      return check() ? (options.characters ?? {}) : undefined
    },
    get settings() {
      return check() ? services.settings() : undefined
    },
    get now() {
      return check() ? tx.draft.state.clock.tick : undefined
    },
    slice(name: string) {
      return check() ? tx.view(own(tx.draft.state.slices, name) ?? null) : undefined
    },
    get random() {
      if (!check()) return undefined
      if (mode === 'read') throw new RuntimeError('HS6025', {})
      random ??= guardRandom(tx.random)
      return random
    },
    update(target: string, recipe: (draft: JsonValue) => JsonValue | undefined) {
      if (!writable()) return
      const state = tx.draft.state
      const base =
        target === 'vars'
          ? state.vars
          : target === 'block'
            ? (own(state.blocks, site.node.id)?.state ?? null)
            : own(state.slices, target)
      if (base === undefined) throw new RuntimeError('HS6032', { target })
      if (target !== 'vars' && target !== 'block') {
        const slice = own(options.slices ?? {}, target)
        if (slice?.owner !== undefined && slice.owner !== actingPlugin())
          throw new RuntimeError('HS6041', {
            target,
            owner: slice.owner,
            actor: actingPlugin() ?? null,
          })
      }
      const result = services.immer.produce(tx.plain(base), recipe)
      json(result, 'Updated state')
      if (target === 'vars') {
        if (result === null || typeof result !== 'object' || Array.isArray(result))
          throw new RuntimeError('HS6023', { name: 'Variables object' })
        state.vars = result
      } else if (target === 'block')
        state.blocks = {
          ...state.blocks,
          [site.node.id]: { ...own(state.blocks, site.node.id), state: result },
        }
      else state.slices = safeWrite(state.slices, target, result)
    },
  } as FunctionContext
  return {
    ctx,
    check,
    close() {
      active = false
    },
  }
}
export function commandContext(
  services: ContextServices,
  first: boolean,
  readonly: boolean,
): {
  ctx: CommandContext
  outcome(value: unknown): Outcome
  close(): void
} {
  const cap = capability(services, readonly ? 'read' : 'write')
  const { site, tx } = services
  const schema = own(services.options.commands, site.node.op) ?? {}
  const env = services.env(readonly ? 'read' : 'random')
  const args = tx.view(
    argumentsFor(
      site.node,
      schema,
      first ? site.act : tx.plain(site.act),
      env,
      first,
      services.options.commands,
    ),
  )
  const items = tx.view(itemsFor(site.node, tx.draft.state, env, services.options.commands))
  const handlers = tx.view(handlersFor(site.node, tx.draft.state, services.env('read')))
  const instance = site.act.instance ?? ''
  const outcomes = new WeakSet<object>()
  const make = (value: object): Outcome => {
    if (!cap.check()) return undefined as unknown as Outcome
    if (readonly) throw new RuntimeError('HS6025', {})
    outcomes.add(value)
    return value as Outcome
  }
  const node = Object.freeze({ id: site.node.id, op: site.node.op })
  const ctx = Object.defineProperties(cap.ctx, {
    node: { get: () => (cap.check() ? node : undefined) },
    args: { get: () => (cap.check() ? args : undefined) },
    items: { get: () => (cap.check() ? items : undefined) },
    handlers: { get: () => (cap.check() ? handlers : undefined) },
  }) as CommandContext
  ctx.diagnostic = (message) => {
    if (!cap.check()) return
    if (readonly) throw new RuntimeError('HS6025', {})
    if (typeof message !== 'string')
      throw new RuntimeError('HS6023', { name: 'Diagnostic message (string)' })
    services.diagnostic({
      kind: 'plugin-diagnostic',
      tick: tx.draft.state.clock.tick,
      id: instance,
      message,
    })
  }
  ctx.emit = (name, ...args) => {
    if (readonly) {
      if (cap.check()) throw new RuntimeError('HS6025', {})
      return
    }
    if (!cap.check()) return
    json(args, 'Event arguments')
    const event = resolveEvent(services.options, site, name, args)
    const state = tx.draft.state
    state.queue.push({ tick: state.clock.tick, seq: ++state.seq, event })
  }
  ctx.done = (v = null) => {
    if (!cap.check()) return undefined as unknown as Outcome
    json(v, 'Done value')
    return make({ kind: 'done', value: copy(v) })
  }
  ctx.park = (data, opts = {}) => {
    if (!cap.check()) return undefined as unknown as Outcome
    json(data, 'Park data')
    if (opts.wakeAfter !== undefined) duration(opts.wakeAfter)
    return make({ kind: 'park', data: copy(data), ...opts })
  }
  ctx.detach = (data, opts = {}) => {
    if (!cap.check()) return undefined as unknown as Outcome
    if (!readonly && !first) throw new RuntimeError('HS6037', {})
    json(data, 'Detach data')
    if (opts.wakeAfter !== undefined) duration(opts.wakeAfter)
    return make({ kind: 'detach', data: copy(data), ...opts })
  }
  ctx.enterBody = (data = null) => {
    if (!cap.check()) return undefined as unknown as Outcome
    json(data, 'Child data')
    return make({ kind: 'body', data: copy(data) })
  }
  ctx.enterItem = (id, data = null) => {
    if (!cap.check()) return undefined as unknown as Outcome
    json(data, 'Child data')
    return make({ kind: 'item', id, data: copy(data) })
  }
  ctx.effect = (spec, { duration: ms }) => {
    if (!cap.check()) return
    if (readonly) throw new RuntimeError('HS6025', {})
    json(spec, 'Effect spec')
    duration(ms)
    const now = tx.draft.state.clock.tick
    const at = now + ms
    duration(at)
    site.fiber.effectsUntil = Math.max(site.fiber.effectsUntil, at)
    site.act.effectsUntil = Math.max(site.act.effectsUntil ?? now, at)
    // Effects inside a call also belong to parallel ancestors in its callers.
    for (const frame of site.fiber.frames)
      for (const [index, act] of frame.path.entries()) {
        if (act.wait?.kind === 'child' && 'body' in act.wait.slot) {
          // Only parallel waits use numeric wait data; plugin child data is opaque.
          if (isParallel(services.options.program, frame, index))
            act.wait.data = Math.max(typeof act.wait.data === 'number' ? act.wait.data : now, at)
        }
      }
    services.effect({
      spec: copy(spec),
      duration: ms,
      at: now,
      fiber: site.fiber.id,
      instance: site.act.instance ?? '',
    })
  }
  return {
    ctx,
    close() {
      cap.close()
    },
    outcome(result) {
      if (result === undefined) return { kind: 'done', value: null } as Outcome
      if (result === null || typeof result !== 'object' || !outcomes.has(result)) {
        throw new RuntimeError('HS6022', {})
      }
      return result as Outcome
    },
  }
}
