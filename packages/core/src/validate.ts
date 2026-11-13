import { jsonErrorPath } from '@hoshigraph/script'

export const pointer = (key: string): string => key.replaceAll('~', '~0').replaceAll('/', '~1')
/** Shared structural checks. No getters or JSON hooks are executed. */
interface Validator {
  record(v: unknown, p: string): Record<string, unknown>
  json(v: unknown, p: string): void
  keys(v: Record<string, unknown>, keys: readonly string[], p: string): void
  string(v: unknown, p: string): void
  integer(v: unknown, p: string, min?: number): void
  array(v: unknown, p: string): unknown[]
  boolean(v: unknown, p: string): void
  input(v: unknown, p: string): void
  event(v: unknown, p: string): void
  optional(
    v: Record<string, unknown>,
    key: string,
    path: string,
    check: (v: unknown, p: string) => unknown,
  ): void
}
export function validator(fail: (path: string) => never): Validator {
  const record = (value: unknown, path: string): Record<string, unknown> => {
    if (
      value === null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    )
      return fail(path)
    return value as Record<string, unknown>
  }
  const json = (value: unknown, path: string): void =>
    validateJson(value, (p) => fail(`${path}${p}`))
  const keys = (v: Record<string, unknown>, allowed: readonly string[], p: string): void => {
    for (const k of Object.keys(v)) if (!allowed.includes(k)) fail(`${p}/${pointer(k)}`)
  }
  const string = (v: unknown, p: string): void => {
    if (typeof v !== 'string') fail(p)
  }
  const integer = (v: unknown, p: string, min = 0): void => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min) fail(p)
  }
  const array = (v: unknown, p: string): unknown[] => (Array.isArray(v) ? v : fail(p))
  const boolean = (v: unknown, p: string): void => {
    if (typeof v !== 'boolean') fail(p)
  }
  const optional = (
    v: Record<string, unknown>,
    key: string,
    path: string,
    check: (v: unknown, p: string) => unknown,
  ): void => {
    if (Object.hasOwn(v, key)) check(v[key], `${path}/${pointer(key)}`)
  }
  const event = (value: unknown, path: string): void => {
    const e = record(value, path)
    string(e.target, `${path}/target`)
    string(e.name, `${path}/name`)
    array(e.args, `${path}/args`)
  }
  const input = (value: unknown, path: string): void => {
    const obj = record(value, path)
    string(obj.kind, `${path}/kind`)
    if (obj.kind === 'event') event(obj, path)
  }
  return { record, json, keys, string, integer, array, boolean, input, optional, event }
}

export function validateJson(value: unknown, fail: (path: string) => never): void {
  const path = jsonErrorPath(value)
  if (path !== null) fail(path)
}
