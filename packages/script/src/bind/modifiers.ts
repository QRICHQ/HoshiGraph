import type { AstModifier } from '../ast/types'
import type { IRModifier } from '../ir/types'
import { nameSyntax } from '../syntax/navigation'
import { builtinModifiers } from './builtins'
import { type BindingContext, lookup, report } from './context'
import { expression } from './scope'

export function modifiers(
  values: AstModifier[],
  allowed: string[] | undefined,
  ctx: BindingContext,
): IRModifier[] {
  const seen = new Set<string>()
  return values.map((value) => {
    const syntax = nameSyntax(value.syntax)
    const schema = Object.hasOwn(builtinModifiers, value.name)
      ? builtinModifiers[value.name]
      : lookup(ctx, ctx.env.registry.modifiers.get(value.name), syntax, 'HS2105', value.name)
          ?.schema
    if (schema && !allowed?.includes(value.name))
      report(ctx, syntax, 'HS2115', { name: value.name })
    if (seen.has(value.name)) report(ctx, syntax, 'HS2116', { name: value.name })
    seen.add(value.name)
    if (schema && (schema.arg === 'expr') !== !!value.arg)
      report(ctx, syntax, 'HS2117', { name: value.name, expected: schema.arg })
    return { name: value.name, ...(value.arg ? { arg: expression(value.arg, ctx) } : {}) }
  })
}
