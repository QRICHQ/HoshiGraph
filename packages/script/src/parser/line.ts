/** Text-only line classification and per-line grammar dispatch. */
import { DiagnosticCode, DiagnosticMessages, type DiagnosticSink } from '../diagnostics'
import { type GreenElement, type GreenNode, node, token } from '../syntax/green'
import type { SyntaxKind } from '../syntax/kinds'
import { assignment, expression } from './expression'
import { textContent } from './inline'
import { IDENTIFIER, INLINE_SPACES, PROPERTY_START } from './patterns'
import { prefix } from './prefixes'
import { boundaries, Reader } from './reader'
import type { ScannedLine } from './scanner'
import { argumentsList, value } from './values'

/** Text-derived context inherited from the immediately owning block. */
export interface LineContext {
  /** Immediate owning command; selects property and list-item grammar. */
  readonly command?: string
  /** Whether this block treats every nontrivia line as speaker text. */
  readonly speaker?: boolean
}
/** Per-line syntax and structural decisions used by the block parser. */
export interface ParsedLine {
  /** The immutable physical line, before its nested block is attached. */
  readonly green: GreenNode
  /** Parsed command name, if this is a command line. */
  readonly command?: string
  /** Whether a speaker prefix is followed only by whitespace. */
  readonly opensSpeakerBlock: boolean
  /** Zero for other lines, one for global labels, and two for local labels. */
  readonly labelLevel: 0 | 1 | 2
  /** Whether a deeper following line is a permitted block body. */
  readonly canBlock: boolean
}

const fullWidth: Readonly<Record<string, string>> = { '＠': '@', '＄': '$', '＃': '#', '－': '-' }

function modifiers(text: string, brackets: [number, number][]): number {
  let end = text.trimEnd().length
  let start = end
  for (let i = brackets.length - 1; i >= 0; i--) {
    const pair = brackets[i]
    if (!pair || pair[1] !== end || pair[0] === 0 || !/\s/u.test(text[pair[0] - 1] ?? '')) break
    start = pair[0]
    end = text.slice(0, start).trimEnd().length
  }
  return start
}

function readModifiers(reader: Reader, children: GreenElement[]): void {
  while (!reader.done) {
    children.push(...reader.spaces())
    if (reader.done) break
    const parts: GreenElement[] = [...reader.expect('['), ...reader.spaces()]
    const name = reader.name()
    if (name) parts.push(name)
    else reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].modifierName)
    parts.push(...reader.spaces())
    if (!reader.at(']')) reader.readInto(parts, expression)
    parts.push(...reader.spaces(), ...reader.expect(']'))
    children.push(reader.complete('ModifierGroup', parts))
    if (!reader.at('[') && !INLINE_SPACES.test(reader.rest)) {
      reader.finish(children)
      break
    }
  }
}

function label(reader: Reader, children: GreenElement[], count: number): void {
  children.push(reader.take('Punctuation', count), ...reader.spaces())
  const name = reader.name()
  if (name) children.push(name)
  else reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].labelName)
  children.push(...reader.spaces())
  if (reader.at('(')) {
    const params: GreenElement[] = [reader.take('Punctuation', 1), ...reader.spaces()]
    while (!reader.done && !reader.at(')')) {
      const param = reader.name()
      if (!param) {
        reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].labelParameter)
        break
      }
      params.push(param, ...reader.spaces())
      if (!reader.at(',')) break
      params.push(reader.take('Punctuation', 1), ...reader.spaces())
    }
    params.push(...reader.expect(')'))
    children.push(reader.complete('ParameterList', params))
  }
}

function command(reader: Reader, children: GreenElement[]): string {
  children.push(reader.take('Punctuation', 1))
  const name = reader.commandName()
  if (!name) {
    reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].commandName)
    return ''
  }
  children.push(name)
  if (!reader.done && !INLINE_SPACES.test(reader.rest)) {
    reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].commandSpacing)
    return name.text
  }
  if (['if', 'elif', 'match'].includes(name.text)) reader.readInto(children, expression)
  else if (name.text === 'set') reader.readInto(children, assignment)
  else if (name.text === 'for') {
    children.push(...reader.spaces())
    const parts: GreenElement[] = []
    const variable = reader.name()
    if (variable) parts.push(variable)
    else reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].loopVariable)
    parts.push(...reader.spaces())
    const keyword = reader.name()
    if (keyword) parts.push(keyword.text === 'in' ? token('Keyword', keyword.text) : keyword)
    if (keyword?.text !== 'in')
      reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].loopIn)
    reader.readInto(parts, expression)
    children.push(reader.complete('ForClause', parts))
  } else reader.readInto(children, argumentsList)
  return name.text
}

/** Classify and parse physical lines without plugins or a speaker registry. */
export function parseLine(
  line: ScannedLine,
  context: LineContext,
  diagnostics: DiagnosticSink,
): ParsedLine {
  const { body } = line
  const children: GreenElement[] = line.indent ? [token('Whitespace', line.indent)] : []
  const base = line.start + line.indent.length
  let classified = body
  if (!context.speaker) {
    const prefixLength = /^[#＃]{2}/u.test(body) ? 2 : 1
    let first = -1
    let last = 0
    for (let i = 0; i < prefixLength; i++) {
      const replacement = fullWidth[body[i] ?? '']
      if (replacement) {
        if (first < 0) first = i
        last = i + 1
        classified = classified.slice(0, i) + replacement + classified.slice(i + 1)
      }
    }
    if (first >= 0)
      diagnostics.report(
        DiagnosticCode.FullWidth,
        DiagnosticMessages[DiagnosticCode.FullWidth],
        base + first,
        base + last,
        classified.slice(first, last),
      )
  }

  let kind: SyntaxKind = 'TextLine'
  let count: 0 | 1 | 2 = 0
  if (!body) kind = 'BlankLine'
  else if (classified.startsWith('//')) kind = 'CommentLine'
  else if (context.speaker) kind = 'BlockLine'
  else if (classified.startsWith('\\')) kind = 'EscapedLine'
  else if (classified.startsWith('@')) kind = 'CommandLine'
  else if (classified.startsWith('$')) kind = 'StateLine'
  else if (classified.startsWith('->')) kind = 'JumpLine'
  else if (classified.startsWith('- ')) kind = 'ListItem'
  else if (classified.startsWith('#')) {
    kind = 'LabelLine'
    count = classified.startsWith('##') ? 2 : 1
  } else if (context.command !== undefined && PROPERTY_START.test(body)) kind = 'PropertyLine'

  const isText = ['TextLine', 'EscapedLine', 'BlockLine', 'BlankLine', 'CommentLine'].includes(kind)
  const boundary = isText
    ? { comment: body.length, brackets: [] }
    : boundaries(body, kind === 'ListItem' && context.command !== 'match')
  const content = body.slice(0, boundary.comment)
  const hasModifiers = ['CommandLine', 'ListItem', 'JumpLine'].includes(kind)
  const modifierStart = hasModifiers ? modifiers(content, boundary.brackets) : content.length
  const reader = new Reader(content.slice(0, modifierStart), base, diagnostics)
  let commandName: string | undefined
  let speaker = false
  if (kind === 'CommandLine') commandName = command(reader, children)
  else if (kind === 'StateLine')
    children.push(reader.take('Punctuation', 1), ...reader.spaces(), assignment(reader))
  else if (kind === 'LabelLine') label(reader, children, count)
  else if (kind === 'JumpLine') {
    children.push(reader.take('Punctuation', 2), ...reader.spaces())
    const target = value(reader)
    if (target.kind !== 'ExpressionValue' && (!isLabelTarget(target) || reader.rest.trim())) {
      reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].jumpTarget)
    }
    children.push(target)
  } else if (kind === 'PropertyLine') {
    const name = reader.name()
    if (name) children.push(name)
    children.push(...reader.spaces(), ...reader.expect('='))
    children.push(...reader.spaces())
    children.push(
      context.command === 'state' || context.command === 'persistent'
        ? expression(reader)
        : value(reader),
    )
  } else if (kind === 'CommentLine') children.push(reader.take('Comment', reader.rest.length))
  else {
    if (kind === 'EscapedLine') children.push(reader.take('Escape', 1))
    if (kind === 'ListItem') children.push(reader.take('Punctuation', 1), ...reader.spaces())
    if (kind === 'TextLine') {
      const parsed = prefix(reader, false)
      if (parsed) {
        children.push(parsed, ...reader.spaces())
        speaker = !reader.rest.trim()
      }
    }
    if (kind === 'BlockLine') {
      const parsed = prefix(reader, true)
      if (parsed) children.push(parsed, ...reader.spaces())
    }
    if (kind === 'ListItem' && context.command === 'match') children.push(value(reader))
    else for (const child of textContent(reader)) children.push(child)
  }
  reader.finish(children)
  if (modifierStart < content.length) {
    readModifiers(
      new Reader(content.slice(modifierStart), base + modifierStart, diagnostics),
      children,
    )
  }
  if (boundary.comment < body.length) children.push(token('Comment', body.slice(boundary.comment)))
  if (line.newline) children.push(token('Newline', line.newline))
  return {
    green: node(kind, children),
    command: commandName,
    opensSpeakerBlock: speaker,
    labelLevel: count,
    canBlock: kind === 'CommandLine' || kind === 'ListItem' || speaker,
  }
}

function isLabelTarget(target: GreenNode): boolean {
  if (target.kind !== 'Value') return false
  const token = target.children[0]
  if (!token || !('text' in token)) return false
  if (token.kind === 'Identifier') return true
  if (token.kind !== 'Path' || token.text.includes('/')) return false
  const path = token.text.startsWith('.') ? token.text.slice(1) : token.text
  return path.split('.').every((part) => IDENTIFIER.exec(part)?.[0] === part)
}
