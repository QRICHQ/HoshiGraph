import type { IRExpr, JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import { builtin } from './builtins'
import type { SeededRandom } from './random'
import { equal, finite, includes, isJsonValue, member, number, toText, truthy } from './values'

export type Effect = 'read' | 'random' | 'write'
export interface EvalFunction {
  effect: Effect
  minArgs: number
  maxArgs?: number
  call(args: readonly JsonValue[]): unknown
}
export interface EvalEnv {
  read(scope: 'state' | 'persistent' | 'data' | 'local', name: string): JsonValue
  fn(name: string): EvalFunction | undefined
  /** Root seed of the evaluated snapshot, including cursor-free read contexts. */
  seed: number
  random?: SeededRandom
  allow: 'read' | 'random'
}
function call(
  expr: Extract<IRExpr, { call: string }>,
  env: EvalEnv,
  statement: boolean,
): JsonValue {
  const fn = builtin(expr.call, env) ?? env.fn(expr.call)
  if (!fn) throw new RuntimeError('HS6008', { name: expr.call })
  const allowed =
    fn.effect === 'read' ||
    (fn.effect === 'random' && env.allow === 'random') ||
    (fn.effect === 'write' && statement)
  if (!allowed)
    throw new RuntimeError('HS6010', {
      name: expr.call,
      effect: fn.effect,
      allow: env.allow,
      statement,
    })
  if (fn.effect === 'random' && !env.random) throw new RuntimeError('HS6011', { name: expr.call })
  if (expr.args.length < fn.minArgs || expr.args.length > (fn.maxArgs ?? Infinity))
    throw new RuntimeError('HS6009', {
      name: expr.call,
      min: fn.minArgs,
      ...(fn.maxArgs === undefined ? {} : { max: fn.maxArgs }),
      actual: expr.args.length,
    })
  const args = expr.args.map((arg) => evaluate(arg, env))
  const value = fn.call(args)
  if (!isJsonValue(value)) throw new RuntimeError('HS6012', { name: expr.call })
  return value
}
/** Shared arithmetic for the future VM's compound assignments; operands are already evaluated. */
export function binary(operator: string, left: JsonValue, right: JsonValue): JsonValue {
  switch (operator) {
    case '??':
      return left === null ? right : left
    case '||':
      return truthy(left) ? left : right
    case '&&':
      return truthy(left) ? right : left
    case '==':
      return equal(left, right)
    case '!=':
      return !equal(left, right)
    case 'in':
      return includes(right, left)
    case '+':
      if (typeof left === 'string' || typeof right === 'string') return toText(left) + toText(right)
      if (Array.isArray(left) && Array.isArray(right)) return [...left, ...right]
      return finite(number(left, operator) + number(right, operator))
    case '-':
      return finite(number(left, operator) - number(right, operator))
    case '*':
      return finite(number(left, operator) * number(right, operator))
    case '/':
    case '%': {
      const a = number(left, operator)
      const b = number(right, operator)
      if (b === 0) throw new RuntimeError('HS6004', {})
      return finite(operator === '/' ? a / b : a % b)
    }
    case '<':
    case '<=':
    case '>':
    case '>=':
      if (
        !(
          (typeof left === 'number' && typeof right === 'number') ||
          (typeof left === 'string' && typeof right === 'string')
        )
      )
        throw new RuntimeError('HS6002', { operation: operator })
      switch (operator) {
        case '<':
          return left < right
        case '<=':
          return left <= right
        case '>':
          return left > right
        default:
          return left >= right
      }
    default:
      throw new RuntimeError('HS6001', { operation: operator })
  }
}
export function evaluate(expr: IRExpr, env: EvalEnv): JsonValue {
  if ('lit' in expr) return typeof expr.lit === 'number' ? finite(expr.lit) : expr.lit
  if ('var' in expr) return env.read(expr.scope, expr.var)
  if ('member' in expr) return member(evaluate(expr.member, env), expr.name)
  if ('index' in expr) return member(evaluate(expr.index, env), evaluate(expr.at, env))
  if ('call' in expr) return call(expr, env, false)
  if ('unary' in expr) {
    const arg = evaluate(expr.arg, env)
    switch (expr.unary) {
      case '!':
        return !truthy(arg)
      case '-':
        return finite(-number(arg, '-'))
      default:
        throw new RuntimeError('HS6001', { operation: expr.unary })
    }
  }
  if ('binary' in expr) {
    const left = evaluate(expr.left, env)
    if (
      (expr.binary === '??' && left !== null) ||
      (expr.binary === '||' && truthy(left)) ||
      (expr.binary === '&&' && !truthy(left))
    )
      return left
    return binary(expr.binary, left, evaluate(expr.right, env))
  }
  if ('cond' in expr) return evaluate(truthy(evaluate(expr.cond, env)) ? expr.then : expr.else, env)
  if ('array' in expr) return expr.array.map((item) => evaluate(item, env))
  if ('object' in expr) {
    const result: Record<string, JsonValue> = Object.create(null)
    for (const [key, value] of expr.object) result[key] = evaluate(value, env)
    return result
  }
  throw new RuntimeError('HS6001', { operation: 'expression' })
}
export function evaluateCallStatement(expr: IRExpr, env: EvalEnv): void {
  if (!('call' in expr)) throw new RuntimeError('HS6001', { operation: 'call statement' })
  call(expr, env, true)
}
