import type { AstCommand } from '../ast/types'
import type { IRExpr, IRModifier } from '../ir/types'
import { type BoundArguments, bindArguments } from './arguments'
import type { BindingContext } from './context'
import { bindLabelCommand } from './labels'
import { modifiers } from './modifiers'
import type { CommandSchema } from './registry'
import { assignmentTarget, expression } from './scope'
import { speakerArguments } from './speaker'

export interface BoundHeader extends BoundArguments {
  mods: IRModifier[]
  condition?: IRExpr
}

/** Bind header values and modifiers, independently of placement and body scopes. */
export function bindCommandHeader(
  command: AstCommand,
  op: string,
  schema: CommandSchema,
  ctx: BindingContext,
): BoundHeader {
  const bound =
    op === 'core.call' || op === 'core.jump'
      ? bindLabelCommand(command, schema, op, ctx)
      : bindArguments(command, speakerArguments(command, ctx), schema, op, ctx)
  const header: BoundHeader = {
    ...bound,
    mods: modifiers(command.modifiers, schema.modifiers, ctx),
  }
  const special = command.special
  if (special?.kind === 'set') {
    if (special.target) header.args.target = { expr: assignmentTarget(special.target, ctx) }
    if (special.operator) header.args.operator = { lit: special.operator }
    header.args.value = {
      expr: expression(
        special.value,
        ctx,
        op === 'core.set' && !special.target ? 'statement' : 'normal',
      ),
    }
  } else if (special?.kind === 'condition') {
    const condition = expression(special.condition, ctx)
    if (op === 'core.match') header.args.value = { expr: condition }
    else header.condition = condition
  } else if (special?.kind === 'for') {
    header.args.variable = { lit: special.variable }
    header.args.iterable = { expr: expression(special.iterable, ctx) }
  }
  return header
}
