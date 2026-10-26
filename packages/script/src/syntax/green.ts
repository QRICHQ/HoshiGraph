/** Immutable, position-independent CST storage. */
import type { SyntaxKind } from './kinds'
/** A green token stores only its kind and original text. */
export interface GreenToken {
  readonly kind: SyntaxKind
  readonly text: string
}

/** An immutable green node, independent of its source position. */
export interface GreenNode {
  readonly kind: SyntaxKind
  readonly length: number
  readonly children: readonly GreenElement[]
}

/** A child in the green CST: either a node or an original-text token. */
export type GreenElement = GreenNode | GreenToken

export function token(kind: SyntaxKind, text: string): GreenToken {
  return Object.freeze({ kind, text })
}

export function lengthOf(element: GreenElement): number {
  return 'text' in element ? element.text.length : element.length
}

/** Construct a position-independent node without changing its children. */
export function node(kind: SyntaxKind, children: readonly GreenElement[]): GreenNode {
  return Object.freeze({
    kind,
    length: children.reduce((sum, child) => sum + lengthOf(child), 0),
    children: Object.freeze([...children]),
  })
}
