import type { DiagnosticFix } from './diagnostics'

/** Apply original-source edits in range order; the first overlapping fix wins. */
export function applyFixes(text: string, fixes: readonly DiagnosticFix[]): string {
  const parts: string[] = []
  let end = 0
  for (const fix of [...fixes].sort(
    (a, b) => a.range.start - b.range.start || a.range.end - b.range.end,
  )) {
    if (fix.range.start < end) continue
    parts.push(text.slice(end, fix.range.start), fix.newText)
    end = fix.range.end
  }
  parts.push(text.slice(end))
  return parts.join('')
}
