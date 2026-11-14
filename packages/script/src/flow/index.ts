import { coreCommands } from '../bind/builtins'
import { isPluginOperation } from '../bind/context'
import type { CommandSchema, SchemaRegistry } from '../bind/registry'
import { CompileDiagnostics } from '../diagnostics'
import type { IRExpr, IRNode, IRProgram } from '../ir/types'

export interface FlowFacts {
  outsideCall: Set<string>
  inCall: Set<string>
}

/** Every executable slot participates in graph edges and resolve ownership. */
export function nestedSequences(node: IRNode): readonly IRNode[][] {
  return [
    node.body ?? [],
    ...(node.branches ?? []).map((a) => a.body),
    ...(node.items ?? []).map((a) => a.body),
    ...(node.handlers ?? []).map((a) => a.body),
  ]
}

export function* statements(body: readonly IRNode[]): Generator<IRNode> {
  const stack = [...body].reverse()
  while (stack.length) {
    const node = stack.pop()
    if (!node) break
    yield node
    stack.push(...nestedSequences(node).flat().reverse())
  }
}

export function staticTarget(node: IRNode): string | undefined {
  const target = node.args.target
  return target && 'ref' in target && target.ref === 'label' ? target.name : undefined
}
export function resetsCall(node: IRNode): boolean {
  return node.mods?.some((mod) => mod.name === 'reset') ?? false
}

function schemaFor(node: IRNode, registry: SchemaRegistry): CommandSchema {
  return isPluginOperation(node.op)
    ? (registry.commands.get(node.op)?.[0]?.schema ?? {})
    : (coreCommands[node.op.slice(5)] ?? {})
}

/** Postorder evaluation uses bounded JS stack space, even for deeply nested IR. */
export function sequenceCompletes(body: readonly IRNode[], registry: SchemaRegistry): boolean {
  const ordered: IRNode[] = []
  const resolved = new Set<IRNode>()
  const pending: { node: IRNode; owner?: IRNode }[] = body.map((node) => ({ node }))
  while (pending.length) {
    const frame = pending.pop()
    if (!frame) break
    const { node, owner } = frame
    ordered.push(node)
    if (node.op === 'core.resolve' && owner) resolved.add(owner)
    const nextOwner = isPluginOperation(node.op) ? node : owner
    for (const child of nestedSequences(node).flat())
      pending.push({ node: child, ...(nextOwner ? { owner: nextOwner } : {}) })
  }
  const continues = new Map<IRNode, boolean>()
  const completes = (nodes: readonly IRNode[]): boolean =>
    nodes.every((node) => continues.get(node) === true)
  for (const node of ordered.reverse()) {
    const schema = schemaFor(node, registry)
    let value: boolean
    switch (schema.flow ?? 'next') {
      case 'next':
        value = true
        break
      case 'never':
        value = false
        break
      case 'body':
        value = completes(node.body ?? [])
        break
      case 'resolve':
        value = resolved.has(node)
        break
      case 'select': {
        const unconditional =
          node.branches?.some((arm) => !arm.cond) ||
          node.items?.some(
            (arm) =>
              !arm.mods?.some((mod) => mod.name === 'if') &&
              (schema.items?.label === 'text' || 'wildcard' in arm.label),
          )
        const arms = [...(node.branches ?? []), ...(node.items ?? []), ...(node.handlers ?? [])]
        value = !unconditional || arms.some((arm) => completes(arm.body))
        break
      }
    }
    continues.set(node, value)
  }
  return completes(body)
}

/** Static NC/MC roots and non-reset jump closure; missing entry deliberately adds no root. */
export function analyzeFlow(
  program: IRProgram,
  registry: SchemaRegistry,
  entry?: string,
  diagnostics: CompileDiagnostics = new CompileDiagnostics(),
): FlowFacts {
  const outsideCall = new Set<string>()
  const inCall = new Set<string>()
  const edges = new Map<string, string[]>()
  const titleEdges = new Map<string, string[]>()
  if (entry !== undefined && Object.hasOwn(program.labels, entry)) outsideCall.add(entry)
  if (Object.hasOwn(program.labels, '_title')) inCall.add('_title')
  for (const label of Object.values(program.labels)) {
    const targets: string[] = []
    edges.set(label.name, targets)
    const titleTargets: string[] = []
    titleEdges.set(label.name, titleTargets)
    for (const node of statements(label.body)) {
      const target = staticTarget(node)
      if (!target || !Object.hasOwn(program.labels, target)) continue
      if (node.op === 'core.call' || node.op === 'core.jump') titleTargets.push(target)
      if (node.op === 'core.call') inCall.add(target)
      if (node.op === 'core.jump') {
        if (resetsCall(node)) outsideCall.add(target)
        else targets.push(target)
      }
    }
  }
  for (const set of [outsideCall, inCall])
    for (const label of set) for (const target of edges.get(label) ?? []) set.add(target)
  const title = new Set<string>(Object.hasOwn(program.labels, '_title') ? ['_title'] : [])
  for (const label of title) for (const target of titleEdges.get(label) ?? []) title.add(target)
  for (const name of title) {
    for (const node of statements(program.labels[name]?.body ?? [])) {
      const target = node.args.target
      const forbidden =
        node.op === 'core.end'
          ? '@end'
          : resetsCall(node)
            ? '[reset]'
            : node.op === 'core.set' && target && 'expr' in target && persistentTarget(target.expr)
              ? 'persistent assignment'
              : undefined
      if (forbidden)
        diagnostics.report(
          program.files[node.src.f] ?? '',
          { range: { start: node.src.s, end: node.src.e } },
          'HS2402',
          { operation: forbidden },
        )
    }
  }
  for (const name of outsideCall) {
    const label = program.labels[name]
    if (!label || !sequenceCompletes(label.body, registry)) continue
    const src = label.body.at(-1)?.src ?? label.src
    diagnostics.report(
      program.files[src.f] ?? '',
      { range: { start: src.s, end: src.e } },
      'HS2401',
      { label: name },
    )
  }
  return { outsideCall, inCall }
}

function persistentTarget(expr: IRExpr): boolean {
  if ('member' in expr) return persistentTarget(expr.member)
  if ('index' in expr) return persistentTarget(expr.index)
  return 'var' in expr && expr.scope === 'persistent'
}

/** Named endings in source order, including nested executable containers. */
export function collectEndings(program: IRProgram): string[] {
  const nodes = Object.values(program.labels).flatMap((label) => [...statements(label.body)])
  nodes.sort((a, b) => a.src.f - b.src.f || a.src.s - b.src.s)
  const endings = new Set<string>()
  for (const node of nodes) {
    const value = node.args.ending
    if (node.op === 'core.end' && value && 'lit' in value && typeof value.lit === 'string')
      endings.add(value.lit)
  }
  return [...endings]
}
