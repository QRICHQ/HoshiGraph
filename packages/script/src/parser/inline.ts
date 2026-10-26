/** Text, inline tags, interpolation, and quoted string contents. */
import { DiagnosticCode, DiagnosticMessages } from '../diagnostics'
import { type GreenElement, type GreenNode, node } from '../syntax/green'
import { expression } from './expression'
import { INLINE_SPACES, TRAILING_SPACES } from './patterns'
import { Reader, textPart } from './reader'
import { actionValue, argumentsList, value } from './values'

/** Text mode does not recognize comments; escapes and tags retain their own boundaries. */
export function textContent(reader: Reader, quote = ''): GreenElement[] {
  const children: GreenElement[] = []
  let start = reader.pos
  const flush = (trivia = false): void => {
    if (reader.pos > start) {
      const end = reader.pos
      reader.pos = start
      const whitespace = trivia
        ? (TRAILING_SPACES.exec(reader.text.slice(start, end))?.[0].length ?? 0)
        : 0
      if (end - start > whitespace) children.push(reader.take('Text', end - start - whitespace))
      if (whitespace) children.push(reader.take('Whitespace', whitespace))
    }
  }
  while (!reader.done && (!quote || !reader.at(quote))) {
    const part = textPart(reader.text, reader.pos, quote)
    if (part.kind === 'Escape') {
      flush()
      children.push(reader.take('Escape', part.end - reader.pos))
      start = reader.pos
    } else if (part.kind === 'Tag') {
      flush()
      const end = part.end - 1
      if (!part.closed) {
        reader.error(DiagnosticMessages[DiagnosticCode.UnclosedTag], DiagnosticCode.UnclosedTag, 1)
        children.push(reader.take('Text', 1))
      } else if (!reader.enter()) {
        children.push(node('Error', [reader.take('Unknown', end + 1 - reader.pos)]))
      } else {
        const open = reader.take('Punctuation', 1)
        const inner = new Reader(
          reader.text.slice(reader.pos, end),
          reader.base + reader.pos,
          reader.diagnostics,
        )
        inner.depth = reader.depth
        const content: GreenElement[] = [open]
        let kind: 'InlineTag' | 'ClosingTag' | 'Interpolation' | 'InlineAction' | 'InlineCommand' =
          'InlineTag'
        if (inner.at('$')) {
          kind = 'Interpolation'
          content.push(inner.take('Punctuation', 1), ...inner.spaces(), expression(inner))
        } else if (inner.at('@')) {
          kind = 'InlineCommand'
          content.push(inner.take('Punctuation', 1))
          const name = inner.commandName()
          if (name) content.push(name)
          else inner.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].inlineCommandName)
          if (!inner.done && !INLINE_SPACES.test(inner.rest))
            inner.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].commandSpacing)
          else inner.readInto(content, argumentsList)
        } else if (inner.at('~')) {
          kind = 'InlineAction'
          content.push(inner.take('Punctuation', 1), actionValue(inner))
        } else {
          if (inner.at('/')) {
            kind = 'ClosingTag'
            content.push(inner.take('Punctuation', 1))
          }
          const name = inner.name()
          if (name) content.push(name)
          else inner.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].inlineTagName)
          if (kind === 'InlineTag' && inner.at('=')) {
            content.push(inner.take('Operator', 1), ...inner.spaces(), value(inner))
          }
        }
        inner.finish(content)
        reader.pos = end
        content.push(reader.take('Punctuation', 1))
        children.push(node(kind, content))
        reader.depth--
      }
      start = reader.pos
    } else reader.pos++
  }
  flush(!quote)
  return children
}

/** Strings reuse inline-tag text mode and retain undecoded escapes. */
export function stringValue(reader: Reader): GreenNode {
  const quote = reader.text[reader.pos] ?? '"'
  const children: GreenElement[] = [reader.take('Quote', 1), ...textContent(reader, quote)]
  if (reader.at(quote)) children.push(reader.take('Quote', 1))
  else
    reader.error(DiagnosticMessages[DiagnosticCode.UnclosedString], DiagnosticCode.UnclosedString)
  return reader.complete('StringValue', children)
}
