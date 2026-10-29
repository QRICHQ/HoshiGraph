import type { JsonValue } from './types'

/** Check data descriptors, never invoke getters or toJSON supplied by a function. */
export function isJsonValue(value: unknown): value is JsonValue {
  const ancestors = new Set<object>()
  function visit(value: unknown): boolean {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
    if (typeof value === 'number') return Number.isFinite(value)
    if (typeof value !== 'object' || ancestors.has(value)) return false
    const array = Array.isArray(value)
    if (
      !array &&
      Object.getPrototypeOf(value) !== null &&
      Object.getPrototypeOf(value) !== Object.prototype
    )
      return false
    ancestors.add(value)
    const keys = Reflect.ownKeys(value)
    if (array && keys.length !== value.length + 1) return false
    for (const key of keys) {
      if (array && key === 'length') continue
      if (typeof key !== 'string') return false
      if (array && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) return false
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!descriptor?.enumerable || !('value' in descriptor) || !visit(descriptor.value))
        return false
    }
    ancestors.delete(value)
    return true
  }
  try {
    return visit(value)
  } catch {
    return false
  }
}
