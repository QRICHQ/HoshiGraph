import type { GameState, QueuedEvent, Timer } from './state'

export type DueEvent = { kind: 'queued'; event: QueuedEvent } | { kind: 'timer'; timer: Timer }
/** Arrival order; deliverability is evaluated by events.ts against the current lock and instances. */
export function due(state: GameState): DueEvent[] {
  const candidates = [
    ...state.queue
      .filter((e) => e.tick <= state.clock.tick)
      .map((event) => ({
        tick: event.tick,
        category: 'input' in event ? 0 : 2,
        seq: event.seq,
        item: { kind: 'queued' as const, event },
      })),
    ...state.timers
      .filter((t) => t.at <= state.clock.tick)
      .map((timer) => ({
        tick: timer.at,
        category: 1,
        seq: Number(timer.id.slice(1)),
        item: { kind: 'timer' as const, timer },
      })),
  ]
  return candidates
    .sort((a, b) => a.tick - b.tick || a.category - b.category || a.seq - b.seq)
    .map((c) => c.item)
}
export function nextTick(state: GameState, end: number): number {
  let next = end
  for (const t of state.timers) if (t.at > state.clock.tick && t.at < next) next = t.at
  for (const e of state.queue) if (e.tick > state.clock.tick && e.tick < next) next = e.tick
  return next
}
