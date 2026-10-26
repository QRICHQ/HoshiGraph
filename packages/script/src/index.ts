/** Public entry point for the lossless .hoshi syntax parser. */
/** File extension for .hoshi scripts. */
export const HOSHI_FILE_EXTENSION = '.hoshi'
/** Script language version; see docs/02-script-language.md. */
export const LANGUAGE_VERSION = '0.1'
export type { Diagnostic, DiagnosticFix } from './diagnostics'
export { DiagnosticCode } from './diagnostics'
export type { ParseResult } from './parser/parse'
export { parse } from './parser/parse'
export type { GreenElement, GreenNode, GreenToken } from './syntax/green'
export type { SyntaxKind, TextRange } from './syntax/kinds'
export type { LinePosition } from './syntax/line-index'
export { LineIndex } from './syntax/line-index'
export { debugDump, print } from './syntax/print'
export type { SyntaxElement } from './syntax/red'
export { SyntaxNode, SyntaxToken } from './syntax/red'
