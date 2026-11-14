import { canonicalJson, fnv1a64, type JsonValue } from '@hoshigraph/script'
import type {
  EffectRecord,
  GameState,
  JsonObject,
  PersistentState,
  ReadonlyJson,
  RuntimeDiagnostic,
  Vm,
  VmOptions,
} from '../index'

export interface StateCapture {
  status: Vm['status']
  diagnostic: RuntimeDiagnostic | null
  state: ReadonlyJson<GameState>
  persistent: ReadonlyJson<PersistentState>
  settings: ReadonlyJson<JsonObject>
  read: number
  effects: EffectRecord[]
}
// C6: committed objects are immutable. Identity caching reuses unchanged shared subtrees.
const hashes = new WeakMap<object, string>()
function structuralHash(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return fnv1a64(canonicalJson(value))
  const cached = hashes.get(value)
  if (cached !== undefined) return cached
  const hash = fnv1a64(
    Array.isArray(value)
      ? `[${value.map(structuralHash).join(',')}]`
      : `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${structuralHash(value[key] as JsonValue)}`)
          .join(',')}}`,
  )
  hashes.set(value, hash)
  return hash
}
export function stateHash(capture: StateCapture): string {
  return structuralHash(capture as unknown as JsonValue)
}
/** One collector shared by recorder and replay; snapshots retain committed references. */
export class Capture {
  private effects: EffectRecord[] = []
  host(
    host: VmOptions['host'],
    operation?: NonNullable<VmOptions['host']>['operation'],
  ): NonNullable<VmOptions['host']> {
    return {
      ...host,
      log: host?.log,
      effect: (e) => {
        this.effects.push(e)
        host?.effect?.(e)
      },
      operation: (op) => {
        operation?.(op)
        host?.operation?.(op)
      },
    }
  }
  take(vm: Vm): StateCapture {
    const effects = this.effects
    this.effects = []
    return {
      status: vm.status,
      diagnostic: vm.diagnostic ?? null,
      state: vm.state,
      persistent: vm.persistent,
      settings: vm.settings,
      read: vm.readIds().length,
      effects,
    }
  }
}
