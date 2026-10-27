/** Parse and lower every file even when earlier phases have errors. */
import { bind } from './bind'
import type { BindEnvironment, RegistryProblem } from './bind/registry'
import { type CompileDiagnostic, CompileDiagnostics } from './diagnostics'
import { analyzeFlow } from './flow'
import type { IRProgram } from './ir/types'
import { type LintOptions, runLint } from './lint'
import { readLocks } from './lock/format'
import { migrate } from './lock/migrate'
import type { IdReport, LockInput, LockUpdate } from './lock/types'
import { lower } from './lower'
import { type ParseResult, parse } from './parser/parse'
import { nameSyntax } from './syntax/navigation'

export interface CompileInput {
  files: { path: string; text: string }[]
  env: BindEnvironment
  locks?: LockInput[]
  gameVersion?: string
  entry?: string
  lint?: LintOptions
}
export interface CompileResult {
  files: { path: string; parse: ParseResult }[]
  program?: IRProgram
  diagnostics: CompileDiagnostic[]
  problems: RegistryProblem[]
  locks: LockUpdate[]
  ids?: IdReport
}
export function compile(input: CompileInput): CompileResult {
  const diagnostics = new CompileDiagnostics()
  const files = [...input.files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => ({ path: file.path, parse: parse(file.text) }))
  const asts = files.map((file) => {
    for (const diagnostic of file.parse.diagnostics)
      diagnostics.add({ ...diagnostic, file: file.path })
    const result = lower({ path: file.path, root: file.parse.root })
    for (const diagnostic of result.diagnostics) diagnostics.add(diagnostic)
    return result.ast
  })
  const result = bind(asts, input.env)
  for (const diagnostic of result.diagnostics) diagnostics.add(diagnostic)
  const previous = readLocks(input.locks ?? [], diagnostics)
  const flow =
    !diagnostics.items.some((d) => d.severity === 'error') && !input.env.registry.problems.length
      ? analyzeFlow(result.program, input.env.registry, input.entry, diagnostics)
      : undefined
  runLint(
    {
      files: asts.map((ast) => ({ path: ast.path, root: ast.syntax, ast })),
      env: input.env,
      scopes: result.scopes,
      ...(flow ? { program: result.program, flow } : {}),
    },
    diagnostics,
    input.lint,
  )
  const success =
    !diagnostics.items.some((d) => d.severity === 'error') && !input.env.registry.problems.length
  const migrated = success
    ? migrate(
        {
          program: result.program,
          subjects: result.subjects,
          previous,
          labelRanges: new Map(
            asts.flatMap((file) =>
              file.labels.map((label) => [label.name, nameSyntax(label.syntax).range] as const),
            ),
          ),
          ...(input.gameVersion === undefined ? {} : { gameVersion: input.gameVersion }),
        },
        diagnostics,
      )
    : undefined
  return {
    files,
    locks: migrated?.locks ?? [],
    ...(migrated ? { ids: migrated.ids } : {}),
    ...(!success ? {} : { program: result.program }),
    diagnostics: diagnostics.items,
    problems: [...input.env.registry.problems],
  }
}
