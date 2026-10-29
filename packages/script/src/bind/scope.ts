import type { AstExpr } from '../ast/types'
import type { IRExpr, JsonValue } from '../ir/types'
import { nameSyntax } from '../syntax/navigation'
import type { SyntaxElement } from '../syntax/red'
import { builtinFunctions } from './builtins'
import { type BindingContext, lookup, report } from './context'

export function declareLocal(ctx: BindingContext, name: string, syntax: SyntaxElement): void {
  if (ctx.locals.has(name) || ctx.globals.has(name)) report(ctx, syntax, 'HS2201', { name })
  else ctx.locals.add(name)
}
export function expression(
  expr: AstExpr,
  ctx: BindingContext,
  position: 'normal' | 'statement' | 'reactive' | 'text' = ctx.valuePosition ?? 'normal',
): IRExpr {
  // Future @when conditions will use the same reactive effect check.
  const recur = (value: AstExpr): IRExpr =>
    expression(value, ctx, position === 'statement' ? 'normal' : position)
  switch (expr.kind) {
    case 'error':
      return { lit: null }
    case 'literal':
      return { lit: expr.value }
    case 'identifier': {
      const scope = ctx.locals.has(expr.name) ? 'local' : ctx.globals.get(expr.name)
      if (!scope) report(ctx, expr.syntax, 'HS2202', { name: expr.name })
      return { var: expr.name, scope: scope ?? 'local' }
    }
    case 'member':
      return { member: recur(expr.object), name: expr.name }
    case 'index':
      return { index: recur(expr.object), at: recur(expr.index) }
    case 'unary':
      return { unary: expr.operator, arg: recur(expr.arg) }
    case 'binary':
      return { binary: expr.operator, left: recur(expr.left), right: recur(expr.right) }
    case 'conditional':
      // biome-ignore lint/suspicious/noThenProperty: The IR contract specifies a JSON then field.
      return { cond: recur(expr.condition), then: recur(expr.then), else: recur(expr.else) }
    case 'array':
      return { array: expr.items.map(recur) }
    case 'object':
      return { object: expr.entries.map((entry) => [entry.name, recur(entry.value)]) }
    case 'call': {
      const args = expr.args.map(recur)
      if (expr.callee.kind !== 'identifier') {
        report(ctx, expr.callee.syntax, 'HS2211', {})
        return { lit: null }
      }
      const name = expr.callee.name
      const schema = Object.hasOwn(builtinFunctions, name)
        ? builtinFunctions[name]
        : lookup(ctx, ctx.env.registry.functions.get(name), expr.callee.syntax, 'HS2204', name)
            ?.schema
      if (schema) {
        const effect = schema.effect ?? 'read'
        if (position === 'text' && effect !== 'read')
          report(ctx, expr.syntax, 'HS2220', { name, effect })
        else if (position === 'reactive' && effect !== 'read')
          report(ctx, expr.syntax, 'HS2219', { name, effect })
        else if (effect === 'write' && position !== 'statement')
          report(ctx, expr.syntax, 'HS2218', { name })
      }
      if (schema && (args.length < schema.minArgs || args.length > (schema.maxArgs ?? Infinity)))
        report(ctx, expr.syntax, 'HS2212', { name, min: schema.minArgs, max: schema.maxArgs })
      return { call: name, args }
    }
  }
}
export function assignmentTarget(target: AstExpr, ctx: BindingContext): IRExpr {
  let root = target
  while (root.kind === 'member' || root.kind === 'index') root = root.object
  const scope = root.kind === 'identifier' ? ctx.globals.get(root.name) : undefined
  if (scope !== 'state' && scope !== 'persistent') report(ctx, target.syntax, 'HS2205', {})
  return expression(target, ctx)
}
/** Only the D64 constant grammar is folded; this is not an expression evaluator. */
export function constant(expr: AstExpr, ctx: BindingContext): JsonValue | undefined {
  switch (expr.kind) {
    case 'literal':
      return expr.value
    case 'error':
      return undefined
    case 'unary': {
      if (expr.operator !== '-') break
      const value = constant(expr.arg, ctx)
      if (typeof value === 'number') return -value
      if (value === undefined) return undefined
      break
    }
    case 'array': {
      const values = expr.items.map((item) => constant(item, ctx))
      return values.some((v) => v === undefined) ? undefined : (values as JsonValue[])
    }
    case 'object': {
      const result: Record<string, JsonValue> = Object.create(null)
      let valid = true
      for (const entry of expr.entries) {
        if (Object.hasOwn(result, entry.name))
          report(ctx, nameSyntax(entry.syntax), 'HS2201', { name: entry.name })
        const value = constant(entry.value, ctx)
        if (value === undefined) valid = false
        else result[entry.name] = value
      }
      return valid ? result : undefined
    }
  }
  report(ctx, expr.syntax, 'HS2206', {})
  return undefined
}
