import {
  copy,
  type GameState,
  type JsonObject,
  type PersistentState,
  type VmOptions,
} from './state'

/** Pure reconciliation; hot reload may retain deleted state variables. */
export function reconcileVars(
  defaults: JsonObject,
  saved: JsonObject,
  keepDeleted: boolean,
): { value: JsonObject; added: string[]; dropped: string[] } {
  const added = Object.keys(defaults)
    .filter((k) => !Object.hasOwn(saved, k))
    .sort()
  const dropped = keepDeleted
    ? []
    : Object.keys(saved)
        .filter((k) => !Object.hasOwn(defaults, k))
        .sort()
  const value = Object.fromEntries([
    ...added.map((k) => [k, copy(defaults[k])]),
    ...Object.entries(saved).filter(([k]) => keepDeleted || Object.hasOwn(defaults, k)),
  ]) as JsonObject
  return { value, added, dropped }
}
export function reconcilePersistent(options: VmOptions): {
  value: PersistentState
  added: string[]
} {
  const vars = reconcileVars(options.program.persistent, options.persistent?.vars ?? {}, true)
  return {
    value: { vars: copy(vars.value), plays: copy(options.persistent?.plays ?? {}) },
    added: vars.added,
  }
}
export function reconcileState(
  options: VmOptions,
  state: GameState,
  keepDeleted = false,
): {
  state: GameState
  vars: { added: string[]; dropped: string[] }
  slices: { added: string[]; unknown: string[] }
} {
  const vars = reconcileVars(options.program.state, state.vars, keepDeleted)
  const defaults = Object.fromEntries(
    Object.entries(options.slices ?? {}).map(([k, v]) => [k, v.initial]),
  )
  const slices = reconcileVars(defaults, state.slices, true)
  return {
    state: { ...state, vars: vars.value, slices: slices.value },
    vars: { added: vars.added, dropped: vars.dropped },
    slices: {
      added: slices.added,
      unknown: Object.keys(state.slices)
        .filter((k) => !Object.hasOwn(defaults, k))
        .sort(),
    },
  }
}
