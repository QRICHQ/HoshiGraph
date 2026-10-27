import {
  type Diagnostic,
  type DiagnosticFix,
  DiagnosticMessages,
  DiagnosticSink,
} from '../diagnostics'
import { applyFixes } from '../edit'
import { type ParseResult, parse } from '../parser/parse'
import { LineIndex } from '../syntax/line-index'
import { children, tokens } from '../syntax/navigation'
import { SyntaxNode, SyntaxToken } from '../syntax/red'
import { fingerprint } from './fingerprint'
import { spacing } from './spacing'

export interface FormatResult {
  text: string
  diagnostics: readonly Diagnostic[]
}

/** Shared by the runtime guard and direct tests with independently parsed trees. */
export function preserveStructure(
  input: string,
  before: SyntaxNode,
  output: ParseResult,
): FormatResult | undefined {
  if (fingerprint(before) === fingerprint(output.root)) return undefined
  const sink = new DiagnosticSink(input)
  sink.report('HS4001', DiagnosticMessages.HS4001, 0, 0)
  return { text: input, diagnostics: sink.items }
}

/** Pure, plugin-independent whitespace edits over the repaired CST. */
export function format(input: string): FormatResult {
  const fixes = parse(input).diagnostics.flatMap((d) =>
    (d.code === 'HS1001' || d.code === 'HS1002') && d.fix ? [d.fix] : [],
  )
  const text = applyFixes(input, fixes)
  const parsed = parse(text)
  const index = new LineIndex(text)
  const errorLines = new Set<number>()
  for (const diagnostic of parsed.diagnostics) {
    if (diagnostic.severity !== 'error') continue
    const first = index.positionAt(diagnostic.range.start).line
    const last = index.positionAt(Math.max(diagnostic.range.start, diagnostic.range.end - 1)).line
    for (let line = first; line <= last; line++) errorLines.add(line)
  }
  const freezeIndent = parsed.diagnostics.some((d) => /^HS100[3-6]$/.test(d.code))
  const edits: DiagnosticFix[] = []
  const edit = (start: number, end: number, newText: string): void => {
    if (text.slice(start, end) !== newText) edits.push({ range: { start, end }, newText })
  }
  const lines: { node: SyntaxNode; depth: number }[] = []
  const stack = [{ node: parsed.root, depth: 0, string: false }]
  while (stack.length) {
    const frame = stack.pop()
    if (!frame) break
    const { node, depth } = frame
    if (node.kind === 'RawBlock') {
      lines.push({ node, depth })
      const fences = children(node, 'FenceLine')
      const opening = fences[0]
      const oldIndent = opening ? (tokens(opening, 'Whitespace')[0]?.text.length ?? 0) : 0
      const raw = tokens(node, 'RawText')
      let delta = freezeIndent ? 0 : depth * 4 - oldIndent
      if (delta < 0 && raw.some((t) => t.text.trim() && !t.text.startsWith(' '.repeat(-delta))))
        delta = 0
      for (const fence of fences) {
        const first = fence.children()[0]
        edit(
          fence.offset,
          first?.kind === 'Whitespace' ? first.range.end : fence.offset,
          ' '.repeat(oldIndent + delta),
        )
        for (const newline of tokens(fence, 'Newline'))
          edit(newline.range.start, newline.range.end, '\n')
      }
      for (const token of raw) {
        let value = token.text.replace(/\r\n?/g, '\n')
        if (value.trim()) value = delta < 0 ? value.slice(-delta) : ' '.repeat(delta) + value
        edit(token.range.start, token.range.end, value)
      }
      continue
    }
    const isLine =
      node.kind.endsWith('Line') || node.kind === 'ListItem' || node.kind === 'SpeakerBlock'
    if (isLine) lines.push({ node, depth })
    const protectedString = frame.string || node.kind === 'StringValue'
    const inError = errorLines.has(index.positionAt(node.offset).line)
    const elements = node.children()
    if (isLine && node.kind !== 'BlankLine') {
      const first = elements[0]
      if (!freezeIndent)
        edit(
          node.offset,
          first?.kind === 'Whitespace' ? first.range.end : node.offset,
          ' '.repeat(depth * 4),
        )
      if (!inError) {
        const header = elements.filter((e) => !['Newline', 'Block', 'ErrorBlock'].includes(e.kind))
        const last = header.at(-1)
        if (last?.kind === 'Whitespace') {
          // An empty item still needs its lexical separator: bare '-' is narration.
          const emptyItem =
            node.kind === 'ListItem' && header.filter((e) => e.kind !== 'Whitespace').length === 1
          edit(last.range.start, last.range.end, emptyItem ? ' ' : '')
        }
      }
    }
    if (!protectedString && !inError && node.kind !== 'BlankLine') {
      const content = elements.filter(
        (e) =>
          !['Whitespace', 'Newline', 'Block', 'ErrorBlock'].includes(e.kind) &&
          e.range.end > e.range.start,
      )
      for (let i = 1; i < content.length; i++) {
        const left = content[i - 1]
        const right = content[i]
        if (!left || !right) continue
        const gap = text.slice(left.range.end, right.range.start)
        if (!/^[ \t\u3000]*$/.test(gap)) continue
        const replacement = spacing(node, left, right, gap)
        if (replacement !== undefined) edit(left.range.end, right.range.start, replacement)
      }
    }
    for (const element of elements) {
      if (element instanceof SyntaxToken) {
        if (element.kind === 'Newline' && node.kind !== 'BlankLine')
          edit(element.range.start, element.range.end, '\n')
        if (element.kind === 'Bom') edit(element.range.start, element.range.end, '')
      }
    }
    for (let i = elements.length - 1; i >= 0; i--) {
      const element = elements[i]
      if (element instanceof SyntaxNode)
        stack.push({
          node: element,
          depth: depth + (element.kind === 'Block' ? 1 : 0),
          string: protectedString,
        })
    }
  }
  let blanks = 0
  let seenContent = false
  const lastContent = lines.findLastIndex(({ node }) => node.kind !== 'BlankLine')
  for (const [i, { node, depth }] of lines.entries()) {
    if (node.kind !== 'BlankLine') {
      blanks = 0
      seenContent = true
      continue
    }
    blanks++
    const leadingBlock =
      node.parent?.kind === 'Block' &&
      node.parent
        .children()
        .slice(0, node.parent.children().indexOf(node))
        .every((e) => e.kind === 'BlankLine')
    if (!seenContent || i > lastContent || leadingBlock || blanks > (depth ? 1 : 2))
      edit(node.range.start, node.range.end, '')
    else edit(node.range.start, node.range.end, '\n')
  }
  const changed = applyFixes(text, edits)
  const output = changed ? changed.replace(/\n*$/, '\n') : ''
  const result = parse(output)
  return (
    preserveStructure(input, parsed.root, result) ?? {
      text: output,
      diagnostics: result.diagnostics,
    }
  )
}
