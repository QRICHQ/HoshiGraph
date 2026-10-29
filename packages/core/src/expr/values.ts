import { canonicalJson, type JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'

export { isJsonValue } from '@hoshigraph/script'

export function truthy(value: JsonValue): boolean {
  return Boolean(value)
}
export function toText(value: JsonValue): string {
  return typeof value === 'string' ? value : canonicalJson(value)
}
export function equal(left: JsonValue, right: JsonValue): boolean {
  if (left === right) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return false
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((v, i) => equal(v, right[i] as JsonValue))
    )
  }
  if (Array.isArray(right)) return false
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && equal(left[key] as JsonValue, right[key] as JsonValue),
    )
  )
}
export function finite(value: number): number {
  if (!Number.isFinite(value)) throw new RuntimeError('HS6003', {})
  return value
}
export function number(value: JsonValue, operation: string): number {
  if (typeof value !== 'number') throw new RuntimeError('HS6002', { operation })
  return finite(value)
}
export function objectKey(value: JsonValue): string {
  if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value)))
    throw new RuntimeError('HS6006', {})
  return toText(value)
}
export function arrayIndex(value: JsonValue): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
    throw new RuntimeError('HS6007', {})
  return value
}
export function member(container: JsonValue, key: JsonValue): JsonValue {
  if (Array.isArray(container)) {
    const index = arrayIndex(key)
    return Object.hasOwn(container, index) ? (container[index] as JsonValue) : null
  }
  if (container === null || typeof container !== 'object') throw new RuntimeError('HS6005', {})
  const name = objectKey(key)
  return Object.hasOwn(container, name) ? (container[name] as JsonValue) : null
}
export function includes(container: JsonValue, value: JsonValue): boolean {
  if (Array.isArray(container)) return container.some((item) => equal(item, value))
  if (container !== null && typeof container === 'object')
    return Object.hasOwn(container, objectKey(value))
  if (typeof container === 'string' && typeof value === 'string') return container.includes(value)
  throw new RuntimeError('HS6002', { operation: 'in' })
}
