/** Lazy position and parent wrappers over green elements. */
import { type GreenElement, type GreenNode, type GreenToken, lengthOf } from './green'
import type { SyntaxKind, TextRange } from './kinds'

/** Shared red-element positions; ancestor traversal does not use the call stack. */
class SyntaxElementBase {
  constructor(
    readonly green: GreenElement,
    readonly parent: SyntaxNode | undefined,
    private readonly relativeOffset: number,
  ) {}

  get kind(): SyntaxKind {
    return this.green.kind
  }
  get offset(): number {
    let offset = this.relativeOffset
    let parent = this.parent
    while (parent) {
      offset += parent.relativeOffset
      parent = parent.parent
    }
    return offset
  }
  get range(): TextRange {
    return { start: this.offset, end: this.offset + lengthOf(this.green) }
  }
}

/** A red node with lazily created, cached child wrappers. */
export class SyntaxNode extends SyntaxElementBase {
  declare readonly green: GreenNode
  private cachedChildren: readonly SyntaxElement[] | undefined

  constructor(green: GreenNode, parent?: SyntaxNode, relativeOffset = 0) {
    super(green, parent, relativeOffset)
  }

  children(): readonly SyntaxElement[] {
    if (!this.cachedChildren) {
      let offset = 0
      this.cachedChildren = Object.freeze(
        this.green.children.map((child) => {
          const wrapped =
            'text' in child
              ? new SyntaxToken(child, this, offset)
              : new SyntaxNode(child, this, offset)
          offset += lengthOf(child)
          return wrapped
        }),
      )
    }
    return this.cachedChildren
  }
}

/** A red wrapper over an unchanged text token. */
export class SyntaxToken extends SyntaxElementBase {
  declare readonly green: GreenToken

  constructor(green: GreenToken, parent?: SyntaxNode, relativeOffset = 0) {
    super(green, parent, relativeOffset)
  }

  get text(): string {
    return this.green.text
  }
}

/** A positioned red node or token with its parent relationship. */
export type SyntaxElement = SyntaxNode | SyntaxToken
