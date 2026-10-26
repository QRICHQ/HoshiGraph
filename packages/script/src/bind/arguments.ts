import type { AstArgument, AstCommand } from '../ast/types'
import type { IRValue } from '../ir/types'
import { nameSyntax } from '../syntax/navigation'
import { type BindingContext, report } from './context'
import type { ArgSchema, CommandSchema } from './registry'
import { coerce } from './values'

export interface BoundArguments {
  args: Record<string, IRValue>
  wait?: boolean
  result?: string
}
export interface SelectedArguments {
  values: Map<string, AstArgument>
  wait?: boolean
  result?: string
}
/** Select schema slots independently of value coercion, including dedicated core values. */
export function selectArguments(
  command: AstCommand,
  input: AstArgument[],
  schema: CommandSchema,
  op: string,
  ctx: BindingContext,
): SelectedArguments {
  const result: SelectedArguments = { values: new Map() }
  const definitions = schema.args ?? {}
  const entries = Object.entries(definitions)
  let positional = 0
  for (const arg of input) {
    const value = arg.value
    let name: string | undefined
    if (arg.form === 'preposition' && arg.name === 'as') {
      if (
        !schema.returns ||
        value.kind !== 'identifier' ||
        /[./]/.test(value.name) ||
        result.result !== undefined
      )
        report(ctx, value.syntax, 'HS2127', {})
      else result.result = value.name
      continue
    }
    if (arg.form === 'positional') {
      const bare = value.kind === 'identifier' && !/[./]/.test(value.name) ? value.name : undefined
      if (!op.startsWith('core.') && (bare === 'wait' || bare === 'nowait')) {
        if (result.wait !== undefined) report(ctx, value.syntax, 'HS2128', {})
        result.wait = bare === 'wait'
        continue
      }
      if (bare && Object.hasOwn(definitions, bare) && definitions[bare]?.flag) name = bare
      else {
        name = entries.find(([, def]) => def.positional === positional)?.[0]
        positional++
      }
    } else if (arg.form === 'preposition')
      name = entries.find(([, def]) => def.preposition === arg.name)?.[0]
    else name = arg.name
    const def =
      name !== undefined && Object.hasOwn(definitions, name) ? definitions[name] : undefined
    if (!name || !def || (arg.form === 'property' && !def.prop)) {
      if (arg.form === 'property')
        report(ctx, nameSyntax(arg.syntax), 'HS2111', { name: arg.name ?? '' })
      else if (arg.form === 'positional') report(ctx, value.syntax, 'HS2109', {})
      else report(ctx, value.syntax, 'HS2103', { name: arg.name ?? '' })
      continue
    }
    if (def.flag && arg.form !== 'positional') {
      report(ctx, value.syntax, 'HS2126', { name })
      continue
    }
    if (result.values.has(name)) {
      report(ctx, value.syntax, 'HS2112', { name })
      continue
    }
    result.values.set(name, arg)
  }
  for (const [name, def] of entries)
    if (def.required && !result.values.has(name))
      report(ctx, nameSyntax(command.syntax), 'HS2113', { name })
  return result
}
export function bindArguments(
  command: AstCommand,
  input: AstArgument[],
  schema: CommandSchema,
  op: string,
  ctx: BindingContext,
): BoundArguments {
  const { values: selected, ...flags } = selectArguments(command, input, schema, op, ctx)
  const args: Record<string, IRValue> = Object.create(null)
  const definitions = schema.args ?? {}
  let character: string | undefined
  let characterAttrs: string[] = []
  for (const [name, arg] of selected)
    if (definitions[name]?.type === 'character') {
      const value = coerce(arg.value, definitions[name] ?? { type: 'character' }, ctx)
      args[name] = value
      if ('ref' in value && value.ref === 'character') {
        character = value.name
        characterAttrs = value.attrs ?? []
      }
    }
  for (const [name, def] of Object.entries(definitions)) {
    const arg = selected.get(name)
    if (!arg || Object.hasOwn(args, name)) continue
    args[name] = def.flag
      ? { lit: true }
      : coerce(arg.value, def, { ...ctx, parent: op }, character, characterAttrs)
  }
  return {
    args: Object.fromEntries(Object.entries(args).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    ...flags,
  }
}
export function textArguments(schema: CommandSchema): Set<string> {
  return new Set(
    Object.entries(schema.args ?? {})
      .filter(([, arg]: [string, ArgSchema]) => arg.type === 'text')
      .map(([name]) => name),
  )
}
