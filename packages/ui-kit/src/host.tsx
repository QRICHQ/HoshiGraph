/** What the runtime provides to slot components besides their props. */
import { type Context, createContext, useContext } from 'react'
import { type Clock, createClock, useClock } from './clock'

export interface UiHost {
  clock: Clock
  /** Mode of the frame being rendered; `restore` after load, rollback or rollforward. */
  mode(): 'live' | 'restore'
  /** Runs an inline presentational command (D163). */
  inline(command: { op: string; args: Record<string, unknown> }): void
  /** Shell actions for the quick menu. */
  actions: {
    save(): void
    load(): void
    rollback(): void
    canRollback(): boolean
    backlog(): void
    /** Skip and auto are exclusive; toggling one on turns the other off (D182). */
    playMode(): PlayMode
    toggle(mode: 'skip' | 'auto'): void
  }
}
export type PlayMode = 'skip' | 'auto' | null

const fallback: UiHost = {
  clock: createClock(),
  mode: () => 'live',
  inline: () => {},
  actions: {
    save() {},
    load() {},
    rollback() {},
    canRollback: () => false,
    backlog() {},
    playMode: () => null,
    toggle() {},
  },
}
export const HostContext: Context<UiHost> = createContext<UiHost>(fallback)

export function useHost(): UiHost {
  return useContext(HostContext)
}
/** Current logical tick; re-renders every frame while mounted. */
export function useNow(): number {
  return useClock(useHost().clock)
}
