/** Lossless printing and stable debug trees. */
import { type GreenElement, lengthOf } from './green'
import type { SyntaxElement, SyntaxNode } from './red'
/** Print leaves in source order without regenerating syntax or whitespace. */
export function print(input: SyntaxElement | { readonly root: SyntaxNode }): string {
  const root = 'root' in input ? input.root : input
  const stack: GreenElement[] = [root.green]
  const result: string[] = []
  while (stack.length) {
    const current = stack.pop()
    if (!current) break
    if ('text' in current) result.push(current.text)
    else
      for (let i = current.children.length - 1; i >= 0; i--) {
        const child = current.children[i]
        if (child) stack.push(child)
      }
  }
  return result.join('')
}

/** An indented dump with explicit ranges and JSON-escaped token text. */
export function debugDump(root: SyntaxElement): string {
  const lines: string[] = []
  const stack = [{ green: root.green, offset: root.offset, depth: 0 }]
  while (stack.length) {
    const entry = stack.pop()
    if (!entry) break
    const { green, offset, depth } = entry
    const suffix = 'text' in green ? ` ${JSON.stringify(green.text)}` : ''
    lines.push(`${'  '.repeat(depth)}${green.kind}@${offset}..${offset + lengthOf(green)}${suffix}`)
    if (!('text' in green)) {
      let end = offset + green.length
      for (let i = green.children.length - 1; i >= 0; i--) {
        const child = green.children[i]
        if (child) {
          end -= lengthOf(child)
          stack.push({ green: child, offset: end, depth: depth + 1 })
        }
      }
    }
  }
  return `${lines.join('\n')}\n`
}
