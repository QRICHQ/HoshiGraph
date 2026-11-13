import type { JsonValue } from '@hoshigraph/script'

export function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
export function asJson(value: unknown): JsonValue {
  return value as JsonValue
}
