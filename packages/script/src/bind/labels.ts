import type { AstCommand, AstValue } from '../ast/types'
import type { IRValue } from '../ir/types'
import { type BoundArguments, selectArguments } from './arguments'
import { type BindingContext, report } from './context'
import type { CommandSchema } from './registry'
import { coerce } from './values'

export function labelReference(
  value: Extract<AstValue, { kind: 'identifier' | 'call' }>,
  ctx: BindingContext,
  count?: number,
  jump = false,
): IRValue {
  const name = value.name.startsWith('.') ? `${ctx.global}${value.name}` : value.name
  const target = ctx.labels.get(name)
  if (!target) report(ctx, value.syntax, 'HS2203', { name })
  else if (jump && target.params.length) report(ctx, value.syntax, 'HS2209', { name })
  else if (count !== undefined && target.params.length !== count)
    report(ctx, value.syntax, 'HS2208', { name, expected: target.params.length, actual: count })
  return { ref: 'label', name }
}
/** CallValue arguments belong to core control flow, not generic label parameters. */
export function bindLabelCommand(
  command: AstCommand,
  schema: CommandSchema,
  op: string,
  ctx: BindingContext,
): BoundArguments {
  const { values, ...flags } = selectArguments(command, command.args, schema, op, ctx)
  const result: BoundArguments = { args: {}, ...flags }
  const target = values.get('target')?.value
  if (!target) return result
  if (target.kind !== 'identifier' && target.kind !== 'call') {
    result.args.target = coerce(target, { type: 'label' }, ctx)
    return result
  }
  const args = target.kind === 'call' ? target.args : []
  if (args.length) result.args.args = { list: args.map((arg) => coerce(arg, { type: 'any' }, ctx)) }
  result.args.target = labelReference(target, ctx, args.length, op === 'core.jump')
  if (op === 'core.jump' && target.kind === 'call') report(ctx, target.syntax, 'HS2210', {})
  return result
}
