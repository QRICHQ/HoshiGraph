import type { AstFile } from '../ast/types'
import type { BindingContext } from '../bind/context'
import type { BindEnvironment } from '../bind/registry'
import type {
  Diagnostic,
  DiagnosticFix,
  LintDiagnosticCode,
  MessageParameters,
} from '../diagnostics'
import type { FlowFacts } from '../flow'
import type { IRProgram } from '../ir/types'
import type { TextRange } from '../syntax/kinds'
import type { SyntaxNode } from '../syntax/red'

export type LintCode = LintDiagnosticCode
export interface LintOptions {
  severity?: Partial<Record<LintCode, Diagnostic['severity'] | 'off'>>
}
export interface SourceContext {
  files: { path: string; root: SyntaxNode; ast: AstFile }[]
  env: BindEnvironment
  scopes: Pick<BindingContext, 'globals' | 'labels'>
  report<K extends LintCode>(
    code: K,
    file: string,
    range: TextRange,
    params: MessageParameters<K>,
    fix?: DiagnosticFix,
  ): void
}
export interface ProgramContext extends SourceContext {
  program: IRProgram
  flow: FlowFacts
}
export type LintRule =
  | { code: LintCode; kind: 'source'; check(context: SourceContext): void }
  | { code: LintCode; kind: 'program'; check(context: ProgramContext): void }
