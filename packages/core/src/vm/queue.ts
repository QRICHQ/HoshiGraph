import type { GameState, QueuedEvent, Timer } from './state'

export type DueEvent = { kind: 'input'; event: QueuedEvent } | { kind: 'timer'; timer: Timer }
/** Freeze the tick's arrival set before callbacks; newly registered events form the next batch. */
export function due(state: GameState): DueEvent[] {
  const tick = state.clock.tick
  return [
    ...state.queue
      .filter((e) => e.tick === tick)
      .sort((a, b) => a.seq - b.seq)
      .map((event) => ({ kind: 'input' as const, event })),
    ...state.timers
      .filter((t) => t.at === tick)
      .map((timer) => ({ kind: 'timer' as const, timer })),
  ]
}
export function nextTick(state: GameState, end: number): number {
  let next = end
  for (const t of state.timers) if (t.at > state.clock.tick && t.at < next) next = t.at
  for (const e of state.queue) if (e.tick > state.clock.tick && e.tick < next) next = e.tick
  return next
}
