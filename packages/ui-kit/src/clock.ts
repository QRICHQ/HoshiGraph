/** Engine-clock store for components: the runtime publishes the logical tick every frame. */
import { useSyncExternalStore } from 'react'

export interface Clock {
  now(): number
  subscribe(listener: () => void): () => void
}
export interface MutableClock extends Clock {
  set(now: number): void
}

export function createClock(start = 0): MutableClock {
  let current = start
  const listeners = new Set<() => void>()
  return {
    now: () => current,
    set(now) {
      if (now === current) return
      current = now
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Re-renders the caller whenever the logical tick changes. */
export function useClock(clock: Clock): number {
  return useSyncExternalStore(clock.subscribe, clock.now, clock.now)
}
