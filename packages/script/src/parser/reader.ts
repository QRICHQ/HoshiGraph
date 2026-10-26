/** In-line cursor and shared delimiter scanning, without crossing physical lines. */
import { DiagnosticCode, DiagnosticMessages, type DiagnosticSink } from '../diagnostics'
import {
  type GreenElement,
  type GreenNode,
  type GreenToken,
  lengthOf,
  node,
  token,
} from '../syntax/green'
import type { SyntaxKind } from '../syntax/kinds'
import { COMMAND_NAME, IDENTIFIER, INLINE_SPACES } from './patterns'

/** A cursor whose speculative state consists of position and diagnostic count. */
export class Reader {
  pos = 0
  depth = 0
  private pending: GreenToken[] = []
  constructor(
    readonly text: string,
    readonly base: number,
    readonly diagnostics: DiagnosticSink,
  ) {}
  get rest(): string {
    return this.text.slice(this.pos)
  }
  get done(): boolean {
    return this.pos >= this.text.length
  }
  at(text: string): boolean {
    return this.text.startsWith(text, this.pos)
  }
  take(kind: SyntaxKind, size: number): GreenToken {
    const result = token(kind, this.text.slice(this.pos, this.pos + size))
    this.pos += result.text.length
    return result
  }
  spaces(): GreenToken[] {
    const match = INLINE_SPACES.exec(this.rest)
    const spaces = this.pending
    this.pending = []
    if (match) spaces.push(this.take('Whitespace', match[0].length))
    return spaces
  }
  name(): GreenToken | undefined {
    const match = IDENTIFIER.exec(this.rest)
    return match ? this.take('Identifier', match[0].length) : undefined
  }
  commandName(): GreenToken | undefined {
    const name = COMMAND_NAME.exec(this.rest)?.[0]
    return name ? this.take(name.includes('.') ? 'Path' : 'Identifier', name.length) : undefined
  }
  /** Callers own the whitespace preceding an operand or value. */
  readInto(children: GreenElement[], parse: (reader: Reader) => GreenNode): GreenNode {
    children.push(...this.spaces())
    const result = parse(this)
    children.push(result)
    return result
  }
  /** Defer trailing trivia to the caller without changing the recovery cursor. */
  complete(kind: SyntaxKind, children: GreenElement[]): GreenNode {
    let end = children.length
    while (end > 0) {
      const child = children[end - 1]
      if (!child || (child.kind !== 'Whitespace' && lengthOf(child) !== 0)) break
      end--
    }
    const missing: GreenElement[] = []
    const trailing: GreenToken[] = []
    for (const child of children.splice(end)) {
      if (child.kind === 'Whitespace' && 'text' in child) trailing.push(child)
      else missing.push(child)
    }
    this.pending = [...trailing, ...this.pending]
    for (const child of missing) children.push(child)
    return node(kind, children)
  }
  /** Restore all speculative state when the strict prefix grammar fails. */
  speculate(parse: () => GreenNode | undefined): GreenNode | undefined {
    const position = this.pos
    const checkpoint = this.diagnostics.items.length
    const pending = [...this.pending]
    const result = parse()
    if (result && this.diagnostics.items.length === checkpoint) return result
    this.pos = position
    this.pending = pending
    this.diagnostics.restore(checkpoint)
    return undefined
  }
  error(
    message: string,
    code: string = DiagnosticCode.ExpectedSyntax,
    size = 1,
    position: number = this.pos,
  ): void {
    const start = Math.min(position, Math.max(0, this.text.length - 1))
    this.diagnostics.report(
      code,
      message,
      this.base + start,
      this.base + Math.min(this.text.length, start + Math.max(1, size)),
    )
  }
  rejectSingleQuote(): GreenToken {
    this.error(
      DiagnosticMessages[DiagnosticCode.UnexpectedSyntax].singleQuote,
      DiagnosticCode.UnexpectedSyntax,
    )
    return this.take('Unknown', skipString(this.text, this.pos, false).end - this.pos)
  }
  expect(text: string): GreenToken[] {
    if (this.at(text)) return [this.take('Punctuation', text.length)]
    this.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].token(text))
    return []
  }
  finish(children: GreenElement[]): void {
    children.push(...this.spaces())
    if (!this.done) {
      this.error(
        DiagnosticMessages[DiagnosticCode.UnexpectedSyntax].trailingContent,
        DiagnosticCode.UnexpectedSyntax,
        this.rest.length,
      )
      children.push(node('Error', [this.take('Unknown', this.rest.length)]))
    }
  }
  enter(): boolean {
    if (this.depth >= 128) {
      this.error(
        DiagnosticMessages[DiagnosticCode.NestingLimit],
        DiagnosticCode.NestingLimit,
        this.rest.length,
      )
      return false
    }
    this.depth++
    return true
  }
}

/** A lexical span used by both string skipping and CST text construction. */
export interface TextPart {
  readonly kind: 'Escape' | 'Text' | 'Tag' | 'CloseQuote'
  readonly end: number
  readonly closed: boolean
}

/** Return the matching closer; the parser and pre-scan share this table. */
export function matchingClose(open: string): string | undefined {
  return ({ '(': ')', '[': ']', '{': '}' } as Readonly<Record<string, string>>)[open]
}

/** Scan one text unit. Escapes and inline tags have identical boundaries in both users. */
export function textPart(text: string, start: number, quote = '', tags = true): TextPart {
  const char = text[start]
  if (char === '\\') return { kind: 'Escape', end: Math.min(text.length, start + 2), closed: true }
  if (quote && char === quote) return { kind: 'CloseQuote', end: start + 1, closed: true }
  if (
    tags &&
    ((char === '{' && text[start + 1] === '{') || (char === '}' && text[start + 1] === '}'))
  ) {
    return { kind: 'Escape', end: start + 2, closed: true }
  }
  if (tags && char === '{') {
    const end = findTagEnd(text, start)
    return { kind: 'Tag', end: end < 0 ? start + 1 : end + 1, closed: end >= 0 }
  }
  return { kind: 'Text', end: start + 1, closed: true }
}

/** Skip a quoted span. Single quotes are only delimiters for error recovery. */
export function skipString(
  text: string,
  start: number,
  tags = true,
): { end: number; closed: boolean } {
  const quote = text[start] ?? '"'
  let end = start + 1
  while (end < text.length) {
    const part = textPart(text, end, quote, tags)
    end = part.end
    if (part.kind === 'CloseQuote') return { end, closed: true }
  }
  return { end, closed: false }
}

/** Tag braces nest even when an expression contains an object; quoted braces do not. */
export function findTagEnd(text: string, start: number): number {
  let depth = 1
  for (let i = start + 1; i < text.length; i++) {
    const char = text[i]
    if (char === '\\') i = textPart(text, i, '', false).end - 1
    else if (char === '"' || char === "'") i = skipString(text, i, false).end - 1
    else if (char === '{') depth++
    else if (char === matchingClose('{') && --depth === 0) return i
  }
  return -1
}

/** Locate trailing syntax without interpreting names or plugin-specific meanings. */
export function boundaries(
  text: string,
  textMode = false,
): { comment: number; brackets: [number, number][] } {
  const stack: { close: string; start: number }[] = []
  const brackets: [number, number][] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i] ?? ''
    if (char === '\\') {
      i = textPart(text, i).end - 1
      continue
    }
    if (textMode && !stack.length) {
      if (char === '{') {
        i = textPart(text, i).end - 1
        continue
      }
      if ('("\'{}'.includes(char)) continue
    }
    if (char === '"' || char === "'") {
      i = skipString(text, i).end - 1
      continue
    }
    if (char === '/' && text[i + 1] === '/' && /\s/u.test(text[i - 1] ?? ''))
      return { comment: i, brackets }
    const close = matchingClose(char)
    if (close) stack.push({ close, start: i })
    else if (stack.at(-1)?.close === char) {
      const entry = stack.pop()
      if (entry && !stack.length && char === ']') brackets.push([entry.start, i + 1])
    }
  }
  return { comment: text.length, brackets }
}

/** Parse comma-separated values with one shared bracket-boundary policy. */
export function sequence(
  reader: Reader,
  children: GreenElement[],
  open: string,
  parse: (reader: Reader) => GreenNode,
): void {
  const close = matchingClose(open) ?? open
  children.push(...reader.spaces())
  while (!reader.done && !reader.at(close)) {
    const start = reader.pos
    reader.readInto(children, parse)
    children.push(...reader.spaces())
    if (reader.pos === start || !reader.at(',')) break
    children.push(reader.take('Punctuation', 1), ...reader.spaces())
  }
  children.push(...reader.expect(close))
}
