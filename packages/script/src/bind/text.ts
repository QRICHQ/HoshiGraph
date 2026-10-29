import type { AstTextRun } from '../ast/types'
import type { IRTextRun } from '../ir/types'
import { nameSyntax } from '../syntax/navigation'
import { builtinTags } from './builtins'
import { type BindingContext, lookup, report } from './context'
import { bindInline } from './inline'
import { expression } from './scope'
import { coerce } from './values'

export function bindText(runs: AstTextRun[], ctx: BindingContext, character?: string): IRTextRun[] {
  ctx = { ...ctx, valuePosition: 'text' }
  const result: IRTextRun[] = []
  const stack: { name: string; run: AstTextRun }[] = []
  for (const run of runs) {
    if ('text' in run) {
      const last = result.at(-1)
      if (last && 'text' in last) last.text += run.text
      else result.push({ text: run.text })
    } else if ('interpolation' in run) result.push({ expr: expression(run.interpolation, ctx) })
    else if ('tag' in run) {
      const schema = Object.hasOwn(builtinTags, run.tag)
        ? builtinTags[run.tag]
        : lookup(ctx, ctx.env.registry.tags.get(run.tag), nameSyntax(run.syntax), 'HS2301', run.tag)
            ?.schema
      if (schema?.paired) stack.push({ name: run.tag, run })
      if (schema && ((run.arg && !schema.arg) || (!run.arg && schema.arg?.required)))
        report(ctx, nameSyntax(run.syntax), 'HS2306', { name: run.tag })
      result.push({
        tag: run.tag,
        ...(run.arg && schema?.arg
          ? { arg: coerce(run.arg, schema.arg, ctx, character, [], run.tag) }
          : {}),
      })
    } else if ('close' in run) {
      if (stack.at(-1)?.name === run.close) stack.pop()
      else report(ctx, nameSyntax(run.syntax), 'HS2305', { name: run.close, closing: true })
      result.push({ close: run.close })
    } else if ('motion' in run) {
      const value = coerce(
        { kind: 'call', name: run.motion, args: run.args, syntax: run.syntax },
        { type: 'motion' },
        ctx,
        character,
      )
      if ('call' in value)
        result.push({ motion: value.call, ...(value.args.length ? { args: value.args } : {}) })
    } else {
      const command = bindInline(run.command, ctx)
      if (command) result.push({ command })
    }
  }
  for (const open of stack)
    report(ctx, nameSyntax(open.run.syntax), 'HS2305', { name: open.name, closing: false })
  return result
}
