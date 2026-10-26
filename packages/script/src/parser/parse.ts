/** Public parse entry; no plugin, schema, or role registry participates in parsing. */
import { type Diagnostic, DiagnosticSink } from '../diagnostics'
import { SyntaxNode } from '../syntax/red'
import { parseBlocks } from './block'

/** Lossless CST and syntax-only diagnostics for one source string. */
export interface ParseResult {
  /** The root red node, spanning the complete original source. */
  readonly root: SyntaxNode
  /** Diagnostics in discovery order, with at most one code per physical line. */
  readonly diagnostics: readonly Diagnostic[]
}

/** Parse the given source without consulting external state. */
export function parse(text: string): ParseResult {
  const diagnostics = new DiagnosticSink(text)
  return {
    root: new SyntaxNode(parseBlocks(text, diagnostics)),
    diagnostics: Object.freeze(diagnostics.items),
  }
}
