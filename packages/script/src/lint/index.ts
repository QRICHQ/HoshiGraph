import { type CompileDiagnostics, compilerMessage, diagnosticSeverity } from '../diagnostics'
import { rules } from './rules'
import type { LintOptions, ProgramContext, SourceContext } from './types'

export type { LintCode, LintOptions } from './types'

export function runLint(
  input: Omit<SourceContext, 'report'> & Partial<Pick<ProgramContext, 'program' | 'flow'>>,
  diagnostics: CompileDiagnostics,
  options: LintOptions = {},
): void {
  const ctx: SourceContext = {
    ...input,
    report(code, file, range, params, fix) {
      const severity = options.severity?.[code] ?? diagnosticSeverity(code)
      if (severity === 'off') return
      diagnostics.add({
        code,
        file,
        range,
        severity,
        message: compilerMessage(code, params),
        ...(fix ? { fix } : {}),
      })
    },
  }
  for (const rule of rules) {
    if (rule.kind === 'source') rule.check(ctx)
    else if (input.program && input.flow)
      rule.check({ ...ctx, program: input.program, flow: input.flow })
  }
}
