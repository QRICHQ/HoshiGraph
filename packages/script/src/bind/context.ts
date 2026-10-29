import type { AstCommand, AstLabel } from '../ast/types'
import type { CompileDiagnostics, CompilerCode, MessageParameters } from '../diagnostics'
import type { IRExpr } from '../ir/types'
import { nameSyntax } from '../syntax/navigation'
import type { SyntaxElement } from '../syntax/red'
import { coreCommands } from './builtins'
import type { BindEnvironment, CommandSchema, Registered } from './registry'

export type GlobalScope = Exclude<Extract<IRExpr, { var: string }>['scope'], 'local'>
/** Operations not provided by core. */
export function isPluginOperation(op: string): boolean {
  return !op.startsWith('core.')
}
export interface BindingContext {
  valuePosition?: 'text'
  env: BindEnvironment
  diagnostics: CompileDiagnostics
  file: string
  global: string
  globals: Map<string, GlobalScope>
  labels: Map<string, AstLabel>
  locals: Set<string>
  parent?: string
  loops: number
  pluginDepth: number
  use(plugin: string): void
}
export function report<K extends CompilerCode>(
  ctx: BindingContext,
  syntax: SyntaxElement,
  code: K,
  params: MessageParameters<K>,
): void {
  ctx.diagnostics.report(ctx.file, syntax, code, params)
}
/** All plugin vocabulary uses the same ambiguity and ownership rules. */
export function lookup<T>(
  ctx: BindingContext,
  entries: readonly Registered<T>[] | undefined,
  syntax: SyntaxElement,
  code: 'HS2101' | 'HS2105' | 'HS2204' | 'HS2215' | 'HS2216' | 'HS2301',
  name: string,
): Registered<T> | undefined {
  if (!entries?.length) {
    report(ctx, syntax, code, { name })
    return undefined
  }
  if (entries.length !== 1) {
    report(ctx, syntax, 'HS2110', { name, candidates: entries.map((e) => e.name).sort() })
    return undefined
  }
  const entry = entries[0]
  if (entry) ctx.use(entry.plugin)
  return entry
}
export function resolveCommand(
  ctx: BindingContext,
  name: string,
  syntax: SyntaxElement,
): { op: string; schema: CommandSchema } | undefined {
  if (Object.hasOwn(coreCommands, name))
    return { op: `core.${name}`, schema: coreCommands[name] ?? {} }
  const plugin = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : undefined
  if (plugin && !ctx.env.registry.plugins.has(plugin)) {
    report(ctx, syntax, 'HS2102', { name, plugin })
    return undefined
  }
  const found = lookup(ctx, ctx.env.registry.commands.get(name), syntax, 'HS2101', name)
  return found ? { op: found.name, schema: found.schema } : undefined
}
export function placement(
  command: AstCommand,
  op: string,
  schema: CommandSchema,
  ctx: BindingContext,
): void {
  if (schema.parent && !schema.parent.includes(ctx.parent ?? ''))
    report(ctx, nameSyntax(command.syntax), 'HS2107', { name: op, owners: schema.parent })
  if ((op === 'core.break' || op === 'core.continue') && !ctx.loops)
    report(ctx, nameSyntax(command.syntax), 'HS2124', { name: op })
  if (op === 'core.resolve' && !ctx.pluginDepth)
    report(ctx, nameSyntax(command.syntax), 'HS2125', {})
}
