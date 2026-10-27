import type { GreenElement } from '../syntax/green'
import { dedentRaw } from '../syntax/raw'
import type { SyntaxNode } from '../syntax/red'

/** Flat serialization avoids recursion limits even for arbitrarily deep blocks. */
export function fingerprint(root: SyntaxNode): string {
  const result: string[] = []
  const stack: { element?: GreenElement; columns: number }[] = [{ element: root.green, columns: 0 }]
  while (stack.length) {
    const frame = stack.pop()
    if (!frame) break
    const { element, columns } = frame
    if (!element) {
      result.push(']')
      continue
    }
    if (['Whitespace', 'Newline', 'Bom', 'BlankLine'].includes(element.kind)) continue
    if ('text' in element) {
      result.push(
        JSON.stringify([
          element.kind,
          element.kind === 'RawText'
            ? dedentRaw(element.text, columns).replace(/\n$/, '')
            : element.text,
        ]),
      )
      continue
    }
    let rawColumns = columns
    if (element.kind === 'RawBlock') {
      const fence = element.children.find((child) => child.kind === 'FenceLine')
      const indent = fence && 'children' in fence ? fence.children[0] : undefined
      rawColumns = indent?.kind === 'Whitespace' && 'text' in indent ? indent.text.length : 0
    }
    result.push(JSON.stringify(element.kind), '[')
    stack.push({ columns })
    for (let i = element.children.length - 1; i >= 0; i--) {
      const child = element.children[i]
      if (child)
        stack.push({ element: child, columns: child.kind === 'FenceLine' ? 0 : rawColumns })
    }
  }
  return result.join('')
}
