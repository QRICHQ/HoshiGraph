/** Thin helpers over the in-page `DebugSession` (D175): the overlay never opens a socket. */
import type { ExecutionWhere, SourceLocation } from '@hoshigraph/core'

/** The innermost activation of the main fiber: where the story currently stands. */
export function mainLocation(
  where: ExecutionWhere | null,
): { label: string; source: SourceLocation } | null {
  const main = where?.fibers.find((fiber) => fiber.kind === 'main')
  const frame = main?.frames.at(-1)
  if (!frame) return null
  return { label: frame.label, source: frame.path.at(-1)?.source ?? frame.source }
}

export function position(item: { file?: string; line?: number; col?: number }): string {
  if (!item.file) return ''
  return item.line === undefined ? item.file : `${item.file}:${item.line}:${item.col ?? 1}`
}

/**
 * Opens a project file in the local editor through Vite's built-in `/__open-in-editor`
 * middleware. It resolves relative paths against the server's cwd, so the path is made absolute.
 */
export function openInEditor(
  root: string,
  item: { file?: string; line?: number; col?: number },
): void {
  if (!item.file || item.file === '<unknown>') return
  const file = item.file.startsWith('/') ? item.file : `${root.replace(/\/$/, '')}/${item.file}`
  const at = item.line === undefined ? '' : `:${item.line}:${item.col ?? 1}`
  void fetch(`/__open-in-editor?file=${encodeURIComponent(file + at)}`).catch(() => {})
}

export function failure(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export type { DebugIssues as Issues } from '@hoshigraph/runtime'
