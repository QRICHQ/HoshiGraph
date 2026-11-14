import type { IRNode, IRProgram } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import type { Activation, Frame, JsonObject, ReadonlyJson, Slot } from './state'

export function activation(node: IRNode): Activation {
  return { node: node.id, sig: node.sig }
}
const lists = new WeakMap<IRNode[], Map<string, { node: IRNode; index: number }>>()
const children = new WeakMap<IRNode, Map<string, IRNode[]>>()
export function nodeIndex(list: IRNode[]): Map<string, { node: IRNode; index: number }> {
  let index = lists.get(list)
  if (!index) {
    index = new Map(list.map((node, index) => [node.id, { node, index }]))
    lists.set(list, index)
  }
  return index
}
export function childList(node: IRNode, slot: Slot): IRNode[] | undefined {
  let index = children.get(node)
  if (!index) {
    index = new Map<string, IRNode[]>()
    if (node.body) index.set('body', node.body)
    for (const [kind, values] of [
      ['item', node.items],
      ['branch', node.branches],
      ['handler', node.handlers],
    ] as const)
      for (const value of values ?? []) index.set(`${kind}:${value.id}`, value.body)
    children.set(node, index)
  }
  return index.get(
    'body' in slot
      ? 'body'
      : 'item' in slot
        ? `item:${slot.item}`
        : 'branch' in slot
          ? `branch:${slot.branch}`
          : `handler:${slot.handler}`,
  )
}
export function container(node: IRNode, slot: Slot): IRNode[] {
  const body = childList(node, slot)
  if (!body) throw new RuntimeError('HS6020', { detail: 'Missing activation container' })
  return body
}
export function locate(
  program: IRProgram,
  frame: ReadonlyJson<Frame>,
  depth: number = frame.path.length - 1,
): { node: IRNode; list: IRNode[] } {
  let list = program.labels[frame.label]?.body
  if (!list) throw new RuntimeError('HS6018', { label: frame.label })
  for (let i = 0; i <= depth; i++) {
    const act = frame.path[i]
    const node = nodeIndex(list).get(act?.node ?? '')?.node
    if (!node) throw new RuntimeError('HS6020', { detail: 'Missing activation node' })
    if (i === depth) return { node, list }
    if (act?.wait?.kind !== 'child')
      throw new RuntimeError('HS6020', { detail: 'Invalid activation chain' })
    list = container(node, act.wait.slot)
  }
  throw new RuntimeError('HS6020', { detail: 'Empty activation chain' })
}
export function frameAt(program: IRProgram, label: string, locals: JsonObject = {}): Frame {
  if (!Object.hasOwn(program.labels, label)) throw new RuntimeError('HS6018', { label })
  const first = program.labels[label]?.body[0]
  return { label, locals, path: first ? [activation(first)] : [] }
}

/** Shared operation check for effect accounting and wait suppression. */
export function isParallel(program: IRProgram, frame: Frame, index: number): boolean {
  return locate(program, frame, index).node.op === 'core.parallel'
}
