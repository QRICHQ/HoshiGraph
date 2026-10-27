import type { IRExpr, JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import { type EvalEnv, evaluate } from './evaluate'
import { arrayIndex, member, objectKey } from './values'

export interface ResolvedTarget {
  scope: 'state' | 'persistent'
  name: string
  path: (string | number)[]
}
/** Resolve indices once, left to right, before the caller evaluates the RHS. No state reads. */
export function resolveTarget(expr: IRExpr, env: EvalEnv): ResolvedTarget {
  const steps: ({ name: string } | { at: IRExpr })[] = []
  let root = expr
  while ('member' in root || 'index' in root) {
    if ('member' in root) {
      steps.push({ name: root.name })
      root = root.member
    } else {
      steps.push({ at: root.at })
      root = root.index
    }
  }
  if (!('var' in root) || (root.scope !== 'state' && root.scope !== 'persistent'))
    throw new RuntimeError('HS6016', {})
  const path = steps.reverse().map((step) => {
    if ('name' in step) return step.name
    const key = evaluate(step.at, env)
    objectKey(key) // Validate without losing the numeric type required by array indexing.
    return key as string | number
  })
  return { scope: root.scope, name: root.var, path }
}
export function assignPath(
  root: JsonValue,
  path: readonly (string | number)[],
  value: JsonValue,
): JsonValue {
  function write(current: JsonValue, depth: number): JsonValue {
    if (depth === path.length) return value
    const key = path[depth] as string | number
    if (Array.isArray(current)) {
      const index = arrayIndex(key)
      if (index >= current.length || !Object.hasOwn(current, index))
        throw new RuntimeError('HS6017', {})
      const copy = current.slice()
      copy[index] = write(current[index] as JsonValue, depth + 1)
      return copy
    }
    if (current === null || typeof current !== 'object') throw new RuntimeError('HS6005', {})
    const name = objectKey(key)
    const next = write(member(current, name), depth + 1)
    const copy: Record<string, JsonValue> = Object.assign(Object.create(null), current)
    copy[name] = next
    return copy
  }
  return write(root, 0)
}
