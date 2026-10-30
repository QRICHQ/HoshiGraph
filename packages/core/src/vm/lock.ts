import type { Execution } from './core-ops'
import { type SiteIndex, siteAt, waiting } from './fibers'
import { activation } from './path'
import type { Activation, Fiber, GameState, VmOptions } from './state'

export function main(state: GameState): Fiber | undefined {
  return state.fibers.find((f) => f.kind === 'main')
}
export function holder(state: GameState): Fiber | undefined {
  return state.fibers.find((f) => f.id === state.foreground.at(-1))
}
export function busy(state: GameState, act: Activation): boolean {
  return (
    act.instance !== undefined &&
    ((act.wait?.kind === 'child' && 'handler' in act.wait.slot) ||
      state.fibers.some((f) => f.handler?.target === act.instance))
  )
}
export function handoff(options: VmOptions, state: GameState, index?: SiteIndex): boolean {
  const fiber = index ? index.holder : holder(state)
  if (!fiber || fiber.kind === 'handler') return false
  const site = siteAt(options, fiber)
  if (!site) return false
  const schema = Object.hasOwn(options.commands, site.node.op)
    ? options.commands[site.node.op]
    : undefined
  return (
    (!site.act.wait && schema?.foreground === true) ||
    (site.act.wait?.kind === 'park' &&
      schema?.yieldable === true &&
      !(index ? index.busy.has(site.act.instance ?? '') : busy(state, site.act)))
  )
}
export function interrupt(execution: Execution): void {
  const fiber = holder(execution.tx.draft.state)
  const site = fiber && siteAt(execution.services.options, fiber)
  if (!site?.act.instance || !waiting(site.act)) return
  const commands = execution.services.options.commands
  if (!Object.hasOwn(commands, site.node.op) || !commands[site.node.op]?.foreground) return
  const pending = activation(site.node)
  execution.on(site.fiber).cancel(site.frame, site.frame.path.length - 1, 'interrupt')
  site.frame.path.push(pending)
}
