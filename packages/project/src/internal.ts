import path from 'node:path'
import { isIdentifier } from '@hoshigraph/script'

/** Define an own property so names like __proto__ cannot change the object's prototype. */
export function defineEntry<T>(target: Record<string, T>, name: string, value: T): void {
  Object.defineProperty(target, name, { value, enumerable: true })
}
export function isIdentifierValue(value: unknown): value is string {
  return typeof value === 'string' && isIdentifier(value)
}

/** Code-unit order, matching compile() rather than locale-dependent collation. */
export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
export function relativePath(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/')
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}
export function errorCode(error: unknown): string {
  return isRecord(error) && typeof error.code === 'string' ? error.code : 'UNKNOWN'
}
export function errorReason(error: unknown, root: string): string {
  const message = error instanceof Error ? error.message : String(error)
  return (message.split(/\r?\n/)[0] ?? '').replaceAll(root, '.')
}
/** Shared field expectation mechanism; each format supplies its own diagnostic location. */
export function expectField<T>(
  value: unknown,
  predicate: (value: unknown) => value is T,
  path: string,
  expected: string,
  report: (path: string, expected: string) => void,
): value is T {
  if (predicate(value)) return true
  report(path, expected)
  return false
}
/** Package specifiers only; no paths, versions, URLs, or dot segments. */
export function isPackageName(value: unknown): value is string {
  return (
    typeof value === 'string' && /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(value)
  )
}
