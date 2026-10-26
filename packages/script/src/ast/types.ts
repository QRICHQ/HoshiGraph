/** Plugin-independent, decoded syntax. Every node retains its original CST owner. */
import type { SyntaxNode } from '../syntax/red'

export type AstExpr = { syntax: SyntaxNode } & (
  | { kind: 'literal'; value: null | boolean | number | string }
  | { kind: 'identifier'; name: string }
  | { kind: 'member'; object: AstExpr; name: string }
  | { kind: 'index'; object: AstExpr; index: AstExpr }
  | { kind: 'call'; callee: AstExpr; args: AstExpr[] }
  | { kind: 'unary'; operator: '!' | '-'; arg: AstExpr }
  | { kind: 'binary'; operator: string; left: AstExpr; right: AstExpr }
  | { kind: 'conditional'; condition: AstExpr; then: AstExpr; else: AstExpr }
  | { kind: 'array'; items: AstExpr[] }
  | { kind: 'object'; entries: { name: string; value: AstExpr; syntax: SyntaxNode }[] }
  | { kind: 'error' }
)
export type AstValue = { syntax: SyntaxNode } & (
  | { kind: 'identifier'; name: string }
  | { kind: 'number' | 'duration'; value: number }
  | { kind: 'color'; value: string }
  | { kind: 'string'; runs: AstTextRun[] }
  | { kind: 'list'; items: AstValue[] }
  | { kind: 'call'; name: string; args: AstValue[] }
  | { kind: 'expression'; expression: AstExpr }
  | { kind: 'wildcard' | 'error' }
)
export type AstTextRun = { syntax: SyntaxNode } & (
  | { text: string }
  | { interpolation: AstExpr }
  | { tag: string; arg?: AstValue }
  | { close: string }
  | { motion: string; args: AstValue[] }
  | { command: AstCommand }
)
export interface AstArgument {
  form: 'positional' | 'named' | 'preposition' | 'property'
  name?: string
  value: AstValue
  syntax: SyntaxNode
}
export interface AstModifier {
  name: string
  arg?: AstExpr
  syntax: SyntaxNode
}
export interface AstSpeaker {
  name: string
  quoted: boolean
  attrs: AstValue[]
  motions: AstValue[]
  displayName?: AstValue
  prefix: SyntaxNode
  block: boolean
}
export type AstSpecial =
  | { kind: 'condition'; condition: AstExpr }
  | { kind: 'set'; target?: AstExpr; operator?: string; value: AstExpr }
  | { kind: 'for'; variable: string; iterable: AstExpr; syntax: SyntaxNode }
  | { kind: 'speaker'; candidate: AstSpeaker }
export interface AstCommand {
  name: string
  args: AstArgument[]
  modifiers: AstModifier[]
  body: AstCommand[]
  items: AstItem[]
  raw: { text: string; info: string; syntax: SyntaxNode }[]
  branches: AstCommand[]
  special?: AstSpecial
  origin:
    | 'command'
    | 'text'
    | 'speaker'
    | 'speakerBlockLine'
    | 'escaped'
    | 'state'
    | 'jump'
    | 'inline'
  syntax: SyntaxNode
}
export interface AstItem {
  label: AstValue
  modifiers: AstModifier[]
  body: AstCommand[]
  syntax: SyntaxNode
}
export interface AstLabel {
  name: string
  global: string
  params: string[]
  body: AstCommand[]
  syntax: SyntaxNode
}
export interface AstFile {
  path: string
  declarations: AstCommand[]
  labels: AstLabel[]
  syntax: SyntaxNode
}
