import type { IRNode, IRProgram, SrcRef } from './types'

/** Find the deepest header containing an original-source UTF-16 offset. */
export function locate(program: IRProgram, file: string, offset: number): string | undefined {
  const f = program.files.indexOf(file)
  if (f < 0) return undefined
  let found: { id: string; depth: number; width: number } | undefined
  const visit = (entry: { id: string; src: SrcRef }, depth: number): void => {
    const { s, e } = entry.src
    if (
      entry.src.f === f &&
      s <= offset &&
      offset < e &&
      (!found || depth > found.depth || (depth === found.depth && e - s < found.width))
    )
      found = { id: entry.id, depth, width: e - s }
  }
  const stack: { node: IRNode; depth: number }[] = Object.values(program.labels).flatMap((label) =>
    label.body.map((node) => ({ node, depth: 0 })),
  )
  while (stack.length) {
    const entry = stack.pop()
    if (!entry) break
    const { node, depth } = entry
    visit(node, depth)
    for (const child of node.body ?? []) stack.push({ node: child, depth: depth + 1 })
    for (const slot of [
      ...(node.items ?? []),
      ...(node.branches ?? []),
      ...(node.handlers ?? []),
    ]) {
      visit(slot, depth + 1)
      for (const child of slot.body) stack.push({ node: child, depth: depth + 2 })
    }
  }
  return found?.id
}
