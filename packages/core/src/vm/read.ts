import { RuntimeError } from '../diagnostics'
import type { ReadContext } from '../plugin/types'
import { own } from './commands'
import type { CharacterTable, JsonObject, VmSnapshot } from './state'

/** A projection sees committed state and cannot retain a live read capability. */
export function readContext(
  snapshot: VmSnapshot,
  characters: CharacterTable,
  settings: JsonObject,
  isRead: (id: string) => boolean,
  dev: boolean,
  stale: () => void,
): { ctx: ReadContext; close(): void } {
  let active = true
  const get = <T>(fn: () => T): T => {
    if (active) return fn()
    if (dev) throw new RuntimeError('HS6024', {})
    stale()
    return undefined as T
  }
  const denied = (): never => {
    throw new RuntimeError('HS6025', {})
  }
  const ctx: ReadContext = {
    get vars() {
      return get(() => snapshot.state.vars)
    },
    get persistent() {
      return get(() => snapshot.persistent.vars)
    },
    get block() {
      return get(() => null)
    },
    get characters() {
      return get(() => characters)
    },
    get settings() {
      return get(() => settings)
    },
    get now() {
      return get(() => snapshot.state.clock.tick)
    },
    slice: (name) => get(() => own(snapshot.state.slices, name) ?? null),
    isRead: (id) => get(() => isRead(id)),
  }
  Object.defineProperties(ctx, {
    update: { value: denied },
    random: { get: denied },
  })
  return {
    ctx,
    close() {
      active = false
    },
  }
}
