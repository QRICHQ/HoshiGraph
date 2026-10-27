import type { AstCommand } from '../ast/types'
import { CompileDiagnostics } from '../diagnostics'
import { nameSyntax } from '../syntax/navigation'
import { type BindingContext, resolveCommand } from './context'
import { bindCommandHeader } from './header'
import type { BindEnvironment } from './registry'

/** Reuse the argument binders with isolated diagnostics and no placement/body checks. */
export function validCommandHeader(
  command: AstCommand,
  env: BindEnvironment,
  scopes: Pick<BindingContext, 'globals' | 'labels'>,
  global: string,
): boolean {
  const ctx: BindingContext = {
    env,
    ...scopes,
    global,
    diagnostics: new CompileDiagnostics(),
    file: '',
    locals: new Set(),
    loops: 0,
    pluginDepth: 0,
    use: () => {},
  }
  const resolved = resolveCommand(ctx, command.name, nameSyntax(command.syntax))
  if (!resolved) return false
  const { op, schema } = resolved
  bindCommandHeader(command, op, schema, ctx)
  return ctx.diagnostics.items.length === 0
}
