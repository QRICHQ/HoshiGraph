import { canonicalJson, fnv1a64 } from './hash'
import type { IRNode, JsonValue } from './types'

export interface SignatureSlot {
  op: string
  slot: 'body' | 'item' | 'branch' | `handler:${string}`
}
export function signature(
  node: IRNode,
  textArgs: ReadonlySet<string>,
  slots: readonly SignatureSlot[],
): string {
  const args = Object.fromEntries(Object.entries(node.args).filter(([name]) => !textArgs.has(name)))
  const value = {
    op: node.op,
    args,
    slots,
    ...(node.mods ? { mods: node.mods } : {}),
    ...(node.wait !== undefined ? { wait: node.wait } : {}),
    ...(node.result !== undefined ? { result: node.result } : {}),
    ...(node.raw !== undefined ? { raw: node.raw } : {}),
    ...(node.branches ? { branches: node.branches.map((branch) => branch.cond ?? null) } : {}),
  }
  // IR contains JSON data only; stringify also removes optional undefined fields.
  return fnv1a64(canonicalJson(JSON.parse(JSON.stringify(value)) as JsonValue))
}
