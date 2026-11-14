import type { AstCommand } from '../ast/types'
import type { IRTextRun } from '../ir/types'
import { nameSyntax } from '../syntax/navigation'
import { bindArguments } from './arguments'
import { type BindingContext, placement, report, resolveCommand } from './context'
import { bindLabelCommand } from './labels'

export function bindInline(
  command: AstCommand,
  ctx: BindingContext,
): Extract<IRTextRun, { command: unknown }>['command'] | undefined {
  const resolved = resolveCommand(ctx, command.name, nameSyntax(command.syntax))
  if (!resolved) return undefined
  const { op, schema } = resolved
  const args =
    op === 'core.call' || op === 'core.jump'
      ? bindLabelCommand(command, schema, op, ctx)
      : bindArguments(command, command.args, schema, op, ctx)
  if (
    schema.inline !== true ||
    args.wait === true ||
    (schema.body ?? 'none') !== 'none' ||
    args.result !== undefined ||
    ['core.state', 'core.persistent', 'core.data'].includes(op)
  )
    report(ctx, nameSyntax(command.syntax), 'HS2304', {})
  placement(command, op, schema, ctx)
  if (op === 'core.set') report(ctx, nameSyntax(command.syntax), 'HS2132', {})
  return { op, args: args.args, ...(args.wait !== undefined ? { wait: args.wait } : {}) }
}
