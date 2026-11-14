/** Public entry point for lossless .hoshi parsing and the compiler front half. */
/** File extension for .hoshi scripts. */
export const HOSHI_FILE_EXTENSION = '.hoshi'
/** Script language version; see docs/02-script-language.md. */
export const LANGUAGE_VERSION = '0.1'
export type * from './ast/types'
export type * from './bind/registry'
export { createRegistry } from './bind/registry'
export type { CompileInput, CompileResult } from './compile'
export { compile } from './compile'
export type { CompileDiagnostic, Diagnostic, DiagnosticFix } from './diagnostics'
export { DiagnosticCode, lintCodes } from './diagnostics'
export { applyFixes } from './edit'
export { collectEndings } from './flow'
export { type FormatResult, format } from './format'
export { canonicalJson, fnv1a64 } from './ir/hash'
export { isJsonValue, jsonErrorPath } from './ir/json'
export { locate } from './ir/source-map'
export { textArguments } from './ir/text'
export type * from './ir/types'
export type { LintCode, LintOptions } from './lint'
export { lockPath } from './lock/format'
export { renameLabel } from './lock/migrate'
export { resolveAmbiguity } from './lock/resolve'
export type {
  Ambiguity,
  IdChange,
  IdReport,
  LabelRename,
  LockEntry,
  LockFile,
  Tombstone,
} from './lock/types'
export { lower } from './lower'
export type { ParseResult } from './parser/parse'
export { parse } from './parser/parse'
export { isIdentifier } from './parser/patterns'
export type { GreenElement, GreenNode, GreenToken } from './syntax/green'
export type { SyntaxKind, TextRange } from './syntax/kinds'
export type { LinePosition } from './syntax/line-index'
export { LineIndex } from './syntax/line-index'
export { debugDump, print } from './syntax/print'
export type { SyntaxElement } from './syntax/red'
export { SyntaxNode, SyntaxToken } from './syntax/red'
