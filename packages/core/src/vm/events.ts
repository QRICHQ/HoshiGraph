import type { IRHandler, JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import type { EvalEnv } from '../expr/evaluate'
import { equal } from '../expr/values'
import type { CallbackSite } from './commands'
import type { Execution } from './core-ops'
import { inert, instanceSite, type SiteIndex } from './fibers'
import { busy, handoff, holder, interrupt } from './lock'
import { locate } from './path'
import {
  type BlockEvent,
  copy,
  type Fiber,
  type GameState,
  type QueuedEvent,
  type VmOptions,
} from './state'
import { condition, value } from './values'

export function blockEvent(entry: QueuedEvent): BlockEvent | undefined {
  if ('event' in entry) return entry.event
  if (entry.input.kind !== 'event') return undefined
  return {
    target: entry.input.target as string,
    name: entry.input.name as string,
    args: entry.input.args as JsonValue[],
  }
}
export function resolveEvent(
  options: VmOptions,
  site: CallbackSite,
  name: string,
  args: JsonValue[],
): BlockEvent {
  const frames = site.fiber.frames
  for (let f = frames.indexOf(site.frame); f >= 0; f--) {
    const frame = frames[f]
    if (!frame) continue
    const from = frame === site.frame ? frame.path.indexOf(site.act) : frame.path.length - 1
    for (let i = from; i >= 0; i--) {
      const act = frame.path[i]
      if (!act?.instance) continue
      const op = locate(options.program, frame, i).node.op
      const schema = Object.hasOwn(options.commands, op) ? options.commands[op] : undefined
      if (!schema?.events || !Object.hasOwn(schema.events, name)) continue
      const expected = schema.events[name]?.args?.length ?? 0
      if (args.length !== expected)
        throw new RuntimeError('HS6036', { name, expected, actual: args.length })
      return { target: act.instance, name, args: copy(args) }
    }
  }
  throw new RuntimeError('HS6035', { name })
}
export function match(
  state: GameState,
  site: CallbackSite,
  event: BlockEvent,
  env: EvalEnv,
): IRHandler | undefined {
  return (site.node.handlers ?? [])
    .filter(
      (h) =>
        h.event === event.name &&
        h.args.length === event.args.length &&
        !(Object.hasOwn(state.blocks, h.id) && state.blocks[h.id]?.once) &&
        h.args.every(
          (arg, i) => 'wildcard' in arg || equal(value(arg, env), event.args[i] as JsonValue),
        ) &&
        condition(h.mods, env),
    )
    .sort(
      (a, b) =>
        a.args.filter((v) => 'wildcard' in v).length -
          b.args.filter((v) => 'wildcard' in v).length ||
        Number(b.mods?.some((m) => m.name === 'once') ?? false) -
          Number(a.mods?.some((m) => m.name === 'once') ?? false),
    )[0]
}
export type Delivery =
  | { kind: 'defer' | 'dropped-event' | 'unhandled-event' }
  | { kind: 'inline' | 'background'; site: CallbackSite; handler: IRHandler }
export interface DeliveryContext {
  options: VmOptions
  state: GameState
  env(site: CallbackSite): EvalEnv
  index?: SiteIndex
  atHandoff?: boolean
}
export function delivery(context: DeliveryContext, event: BlockEvent): Delivery {
  const { state, options, index } = context
  const site = index
    ? index.instances.get(event.target)
    : instanceSite(options, state, event.target)
  if (!site) return { kind: 'dropped-event' }
  if (
    (index ? index.busy.has(event.target) : busy(state, site.act)) ||
    (site.fiber.kind !== 'background' &&
      site.fiber.id !== (index ? index.holder : holder(state))?.id)
  )
    return { kind: 'defer' }
  const handler = match(state, site, event, context.env(site))
  if (!handler) return { kind: 'unhandled-event' }
  if (site.fiber.kind !== 'background') return { kind: 'inline', site, handler }
  if (
    !handler.mods?.some((m) => m.name === 'interrupt') &&
    !(context.atHandoff ?? handoff(options, state, index))
  )
    return { kind: 'defer' }
  return { kind: 'background', site, handler }
}
export function deliver(
  execution: Execution,
  event: BlockEvent,
  result: Extract<Delivery, { site: CallbackSite }>,
): void {
  const { site, handler } = result
  const state = execution.tx.draft.state
  if (handler.mods?.some((m) => m.name === 'once')) {
    const previous = Object.hasOwn(state.blocks, handler.id) ? state.blocks[handler.id] : undefined
    state.blocks = { ...state.blocks, [handler.id]: { ...previous, once: true } }
  }
  if (result.kind === 'inline') {
    const target = execution.on(site.fiber)
    while (site.fiber.frames.at(-1) !== site.frame) {
      target.cancel(target.frame, 0, 'event')
      site.fiber.frames.pop()
    }
    target.cancel(site.frame, site.frame.path.indexOf(site.act) + 1, 'event')
    target.depart(site.act, { kind: 'event', name: event.name, args: event.args })
    target.removeTimers(site.act)
    const data = site.act.wait && 'data' in site.act.wait ? site.act.wait.data : undefined
    target.enter(site, { handler: handler.id }, data)
    if (site.act.wait?.kind === 'child') site.act.wait.event = copy(event)
  } else {
    if (handler.mods?.some((m) => m.name === 'interrupt')) interrupt(execution)
    const frame = {
      label: site.frame.label,
      locals: copy(execution.tx.view(site.frame.locals)),
      path: site.frame.path.slice(0, site.frame.path.indexOf(site.act) + 1).map(inert),
    }
    const fiber: Fiber = {
      id: `f${++state.seq}`,
      kind: 'handler',
      epoch: state.epoch,
      frames: [frame],
      effectsUntil: 0,
      handler: { target: event.target, id: handler.id, event: copy(event) },
    }
    state.fibers.push(fiber)
    state.foreground.push(fiber.id)
    const act = frame.path.at(-1)
    if (act) execution.on(fiber).enter({ ...site, fiber, frame, act }, { handler: handler.id })
  }
}
