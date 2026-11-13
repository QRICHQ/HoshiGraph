import type { JsonValue } from './types'

/** First invalid JSON pointer (empty means the root), without invoking accessors or JSON hooks. */
export function jsonErrorPath(value: unknown): string | null {
  const ancestors = new Set<object>()
  function visit(value: unknown, path: string): string | null {
    try {
      if (value === null || typeof value === 'string' || typeof value === 'boolean') return null
      if (typeof value === 'number') return Number.isFinite(value) ? null : path
      if (typeof value !== 'object' || ancestors.has(value)) return path
      const array = Array.isArray(value)
      if (
        !array &&
        Object.getPrototypeOf(value) !== null &&
        Object.getPrototypeOf(value) !== Object.prototype
      )
        return path
      ancestors.add(value)
      const keys = Reflect.ownKeys(value)
      if (array && keys.length !== value.length + 1) return path
      for (const key of keys) {
        if (array && key === 'length') continue
        if (typeof key !== 'string') return path
        const child = `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`
        if (array && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) return child
        const descriptor = Object.getOwnPropertyDescriptor(value, key)
        if (!descriptor?.enumerable || !('value' in descriptor)) return child
        const error = visit(descriptor.value, child)
        if (error !== null) return error
      }
      ancestors.delete(value)
      return null
    } catch {
      return path
    }
  }
  return visit(value, '')
}
/** The predicate and diagnostic validators share the same data-descriptor walk. */
export function isJsonValue(value: unknown): value is JsonValue {
  return jsonErrorPath(value) === null
}
