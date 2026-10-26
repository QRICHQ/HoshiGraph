/** UTF-16 offset and physical-line conversion. */
/** A zero-based line and UTF-16 character position. */
export interface LinePosition {
  /** Zero-based physical line number. */
  readonly line: number
  /** Zero-based UTF-16 column, including offsets inside a newline. */
  readonly character: number
}

/** Preserve CRLF; offsets inside a newline belong to the preceding line. */
export class LineIndex {
  readonly starts: readonly number[]
  private readonly length: number

  constructor(text: string) {
    const starts = [0]
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\r' && text[i + 1] === '\n') i++
      else if (text[i] !== '\r' && text[i] !== '\n') continue
      starts.push(i + 1)
    }
    this.starts = Object.freeze(starts)
    this.length = text.length
  }

  positionAt(offset: number): LinePosition {
    offset = Math.max(0, Math.min(this.length, Number.isFinite(offset) ? Math.trunc(offset) : 0))
    let low = 0
    let high = this.starts.length
    while (low + 1 < high) {
      const middle = (low + high) >>> 1
      if ((this.starts[middle] ?? 0) <= offset) low = middle
      else high = middle
    }
    return { line: low, character: offset - (this.starts[low] ?? 0) }
  }

  offsetAt(position: LinePosition): number {
    const line = Math.max(
      0,
      Math.min(
        this.starts.length - 1,
        Number.isFinite(position.line) ? Math.trunc(position.line) : 0,
      ),
    )
    const start = this.starts[line] ?? 0
    const end = this.starts[line + 1] ?? this.length
    const character = Number.isFinite(position.character) ? Math.trunc(position.character) : 0
    return Math.max(start, Math.min(end, start + character))
  }
}
