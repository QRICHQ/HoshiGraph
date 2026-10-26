/** Shared CST navigation for lowering and source mapping. */
import type { SyntaxKind, TextRange } from './kinds'
import { type SyntaxElement, SyntaxNode, SyntaxToken } from './red'

export function children(node: SyntaxNode, kind?: SyntaxKind): SyntaxNode[] {
  return node
    .children()
    .filter(
      (child): child is SyntaxNode => child instanceof SyntaxNode && (!kind || child.kind === kind),
    )
}
export function child(node: SyntaxNode, kind: SyntaxKind): SyntaxNode | undefined {
  return children(node, kind)[0]
}
export function tokens(node: SyntaxNode, kind?: SyntaxKind): SyntaxToken[] {
  return node
    .children()
    .filter(
      (item): item is SyntaxToken => item instanceof SyntaxToken && (!kind || item.kind === kind),
    )
}
export function tokenText(node: SyntaxNode, kind: SyntaxKind): string {
  return tokens(node, kind)[0]?.text ?? ''
}
export function nameSyntax(node: SyntaxNode): SyntaxElement {
  return tokens(node).find((t) => t.kind === 'Identifier' || t.kind === 'Path') ?? node
}
export function headerRange(node: SyntaxNode): TextRange {
  const header: SyntaxElement[] = []
  for (const element of node.children()) {
    if (['Comment', 'Newline', 'Block', 'ErrorBlock'].includes(element.kind)) break
    if (element.kind !== 'Whitespace') header.push(element)
  }
  return {
    start: header[0]?.range.start ?? node.offset,
    end: header.at(-1)?.range.end ?? node.offset,
  }
}

export function blockChildren(node: SyntaxNode): SyntaxNode[] {
  const block = child(node, 'Block')
  return block ? children(block) : []
}
