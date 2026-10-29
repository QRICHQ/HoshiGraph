import type { IRNode, IRProgram } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import type { Activation, Frame, JsonObject, Slot } from './state'

export function activation(node: IRNode): Activation {
  return { node: node.id, sig: node.sig }
}
export function container(node: IRNode, slot: Slot): IRNode[] {
  const body =
    'body' in slot
      ? node.body
      : 'item' in slot
        ? node.items?.find((v) => v.id === slot.item)?.body
        : 'branch' in slot
          ? node.branches?.find((v) => v.id === slot.branch)?.body
          : node.handlers?.find((v) => v.id === slot.handler)?.body
  if (!body) throw new RuntimeError('HS6020', { detail: 'Missing activation container' })
  return body
}
export function locate(
  program: IRProgram,
  frame: Frame,
  depth: number = frame.path.length - 1,
): { node: IRNode; list: IRNode[] } {
  let list = program.labels[frame.label]?.body
  if (!list) throw new RuntimeError('HS6018', { label: frame.label })
  for (let i = 0; i <= depth; i++) {
    const act = frame.path[i]
    const node = list.find((n) => n.id === act?.node)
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
