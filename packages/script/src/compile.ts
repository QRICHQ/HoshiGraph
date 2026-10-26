/** Parse and lower every file even when earlier phases have errors. */
import { bind } from './bind'
import type { BindEnvironment, RegistryProblem } from './bind/registry'
import { type CompileDiagnostic, CompileDiagnostics } from './diagnostics'
import type { IdAssigner } from './ir/ids'
import type { IRProgram } from './ir/types'
import { lower } from './lower'
import { type ParseResult, parse } from './parser/parse'

export interface CompileInput {
  files: { path: string; text: string }[]
  env: BindEnvironment
  ids?: IdAssigner
}
export interface CompileResult {
  files: { path: string; parse: ParseResult }[]
  program?: IRProgram
  diagnostics: CompileDiagnostic[]
  problems: RegistryProblem[]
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
  const result = bind(asts, input.env, input.ids)
  for (const diagnostic of result.diagnostics) diagnostics.add(diagnostic)
  return {
    files,
    ...(diagnostics.items.some((d) => d.severity === 'error') || input.env.registry.problems.length
      ? {}
      : { program: result.program }),
    diagnostics: diagnostics.items,
    problems: [...input.env.registry.problems],
  }
}
