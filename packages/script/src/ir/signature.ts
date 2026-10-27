import { canonicalJson, fnv1a64 } from './hash'
import type { IRBranch, IRHandler, IRItem, IRNode, JsonValue } from './types'

export interface SignatureSlot {
  op: string
  slot: 'body' | 'item' | 'branch' | `handler:${string}`
}
export function signature(
  node: IRNode | IRItem | IRBranch | IRHandler,
  textArgs: ReadonlySet<string>, // For items, 'label' marks a text label to exclude.
  slots: readonly SignatureSlot[],
): string {
  let value: unknown
  if ('op' in node) {
    const args = Object.fromEntries(
      Object.entries(node.args).filter(([name]) => !textArgs.has(name)),
    )
    value = {
      op: node.op,
      args,
      slots,
      ...(node.mods ? { mods: node.mods } : {}),
      ...(node.wait !== undefined ? { wait: node.wait } : {}),
      ...(node.result !== undefined ? { result: node.result } : {}),
      ...(node.raw !== undefined ? { raw: node.raw } : {}),
      ...(node.branches ? { branches: node.branches.map((branch) => branch.cond ?? null) } : {}),
    }
  } else if ('label' in node) {
    value = {
      slots,
      ...(!textArgs.has('label') ? { label: node.label } : {}),
      ...(node.mods ? { mods: node.mods } : {}),
    }
  } else if ('event' in node) {
    value = { slots, args: node.args, ...(node.mods ? { mods: node.mods } : {}) }
  } else {
    value = { slots, ...(node.cond ? { cond: node.cond } : {}) }
  }
  // IR contains JSON data only; stringify also removes optional undefined fields.
  return fnv1a64(canonicalJson(JSON.parse(JSON.stringify(value)) as JsonValue))
}
