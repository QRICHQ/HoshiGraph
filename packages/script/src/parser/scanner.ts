/** Physical-line scanning and indentation recovery widths. */
import { DiagnosticCode, DiagnosticMessages, type DiagnosticSink } from '../diagnostics'
import { INDENT, RECOVERY_WIDTH } from './patterns'

/** Physical source slices; indentation columns deliberately differ from character offsets. */
export interface ScannedLine {
  /** Original UTF-16 offset before indentation, after any file BOM. */
  readonly start: number
  /** Unchanged leading indentation characters. */
  readonly indent: string
  /** Recovery column count, using the shared Tab and U+3000 widths. */
  readonly column: number
  /** Line content excluding indentation and the newline. */
  readonly body: string
  /** Original LF, CRLF, CR, or an empty string at end of file. */
  readonly newline: string
}

/** Retain LF, CRLF, and isolated CR without normalization. */
export function scanLines(text: string): ScannedLine[] {
  const lines: ScannedLine[] = []
  let start = text.charCodeAt(0) === 0xfeff ? 1 : 0
  while (start < text.length) {
    let end = start
    while (end < text.length && text[end] !== '\r' && text[end] !== '\n') end++
    const newline = text[end] === '\r' && text[end + 1] === '\n' ? '\r\n' : text.slice(end, end + 1)
    const content = text.slice(start, end)
    const indent = INDENT.exec(content)?.[0] ?? ''
    let column = 0
    for (const char of indent) column += RECOVERY_WIDTH[char] ?? 1
    lines.push({ start, indent, column, body: content.slice(indent.length), newline })
    start = end + newline.length
  }
  return lines
}

/** Check indentation only in syntax mode; fenced content is exempt. */
export function checkIndent(line: ScannedLine, diagnostics: DiagnosticSink): void {
  let first = -1
  let last = 0
  for (let i = 0; i < line.indent.length; i++) {
    if (RECOVERY_WIDTH[line.indent[i] ?? '']) {
      if (first < 0) first = i
      last = i + 1
    }
  }
  if (first < 0) return
  const replacement = [...line.indent.slice(first, last)]
    .map((char) => ' '.repeat(RECOVERY_WIDTH[char] ?? 1))
    .join('')
  diagnostics.report(
    DiagnosticCode.IndentCharacter,
    DiagnosticMessages[DiagnosticCode.IndentCharacter],
    line.start + first,
    line.start + last,
    replacement,
  )
}
