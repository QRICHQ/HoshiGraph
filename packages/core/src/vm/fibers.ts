import type { CallbackSite } from './commands'
import { locate } from './path'
import { type Activation, copy, type Fiber, type GameState, type VmOptions } from './state'

export function waiting(act: Activation): boolean {
  return act.wait?.kind === 'park' || act.wait?.kind === 'child'
}
export function siteAt(options: VmOptions, fiber: Fiber): CallbackSite | undefined {
  const frame = fiber.frames.at(-1)
  const act = frame?.path.at(-1)
  return frame && act ? { fiber, frame, act, node: locate(options.program, frame).node } : undefined
}
export function instanceSite(
  options: VmOptions,
  state: GameState,
  instance: string,
): CallbackSite | undefined {
  for (const fiber of state.fibers)
    for (const frame of fiber.frames)
      for (const [i, act] of frame.path.entries())
        if (act.instance === instance && waiting(act))
          return { fiber, frame, act, node: locate(options.program, frame, i).node }
  return undefined
}
/** Ephemeral: built once for a scheduling probe, never retained across steps. */
export interface SiteIndex {
  fibers: Map<string, Fiber>
  instances: Map<string, CallbackSite>
  busy: Set<string>
  holder: Fiber | undefined
}
export function indexSites(options: VmOptions, state: GameState): SiteIndex {
  const fibers = new Map<string, Fiber>()
  const instances = new Map<string, CallbackSite>()
  const busy = new Set<string>()
  for (const fiber of state.fibers) {
    fibers.set(fiber.id, fiber)
    if (fiber.handler) busy.add(fiber.handler.target)
    for (const frame of fiber.frames)
      for (const [i, act] of frame.path.entries()) {
        if (act.instance === undefined || !waiting(act)) continue
        instances.set(act.instance, {
          fiber,
          frame,
          act,
          node: locate(options.program, frame, i).node,
        })
        if (act.wait?.kind === 'child' && 'handler' in act.wait.slot) busy.add(act.instance)
      }
  }
  return { fibers, instances, busy, holder: fibers.get(state.foreground.at(-1) ?? '') }
}
/** Location only: never copy capabilities, loop progress or an inline event. */
export function inert(act: Activation): Activation {
  return {
    node: act.node,
    sig: act.sig,
    ...(act.wait?.kind === 'child'
      ? { wait: { kind: 'child', slot: copy(act.wait.slot) } as const }
      : {}),
  }
}
export function removeFiber(state: GameState, fiber: Fiber): void {
  state.fibers = state.fibers.filter((f) => f.id !== fiber.id)
  state.foreground = state.foreground.filter((id) => id !== fiber.id)
  state.timers = state.timers.filter((t) => t.fiber !== fiber.id)
}
