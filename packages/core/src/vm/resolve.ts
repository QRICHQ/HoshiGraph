import { type IRProgram, renameLabel } from '@hoshigraph/script'
import { waiting } from './fibers'
import { activation, childList, nodeIndex } from './path'
import type { LoadReport, ResolutionIssue } from './save'
import type { Fiber, Frame, GameState } from './state'

function resolveFrame(
  program: IRProgram,
  fiber: Fiber,
  frame: Frame,
  index: number,
): { frame: Frame; issue?: ResolutionIssue; restartable: boolean } {
  const label = renameLabel(
    frame.label,
    (name) => Object.hasOwn(program.labels, name),
    program.renames,
  )
  const resolved = label === frame.label ? frame : { ...frame, label }
  const base = { fiber: fiber.id, kind: fiber.kind, frame: index, label: frame.label }
  const fail = (
    reason: ResolutionIssue['reason'],
    depth: number | null = null,
    extra = {},
  ): ResolutionIssue => ({
    ...base,
    reason,
    depth,
    node: depth === null ? null : (frame.path[depth]?.node ?? null),
    ...extra,
  })
  const target = Object.hasOwn(program.labels, label) ? program.labels[label] : undefined
  if (!target) return { frame: resolved, issue: fail('label'), restartable: false }
  if (target.params.some((p) => !Object.hasOwn(frame.locals, p)))
    return { frame: resolved, issue: fail('params'), restartable: false }
  let list = target.body
  for (const [depth, act] of frame.path.entries()) {
    const node = nodeIndex(list).get(act.node)?.node
    if (!node) return { frame: resolved, issue: fail('node', depth), restartable: true }
    if (node.sig !== act.sig)
      return {
        frame: resolved,
        issue: fail('sig', depth, { expected: act.sig, actual: node.sig }),
        restartable: true,
      }
    if (act.wait?.kind === 'child') {
      const next = childList(node, act.wait.slot)
      if (!next) return { frame: resolved, issue: fail('container', depth), restartable: true }
      list = next
    }
  }
  return { frame: resolved, restartable: true }
}
/** Resolve committed state without drafts or lifecycle calls. */
export function resolveState(
  program: IRProgram,
  state: GameState,
): {
  state: GameState
  issues: ResolutionIssue[]
  restart: LoadReport['restart']
  discarded: string[]
  restartable: boolean
} {
  const issues: ResolutionIssue[] = []
  const discarded = new Set<string>()
  let restart: LoadReport['restart'] = null
  let restartable = true
  const fibers = state.fibers.map((fiber) => {
    let first = -1
    const frames = fiber.frames.map((frame, index) => {
      const result = resolveFrame(program, fiber, frame, index)
      if (result.issue) {
        issues.push(result.issue)
        if (first === -1) {
          first = index
          if (fiber.kind === 'main') {
            restartable = result.restartable
            if (result.restartable)
              restart = { fiber: fiber.id, frame: index, label: result.frame.label }
          }
        }
      }
      return result.frame
    })
    if (first !== -1) {
      if (fiber.kind !== 'main') discarded.add(fiber.id)
      else if (restartable) {
        const frame = frames[first] as Frame
        const label = program.labels[frame.label]
        if (label) {
          frames.splice(first, frames.length - first, {
            label: frame.label,
            locals: Object.fromEntries(
              label.params.map((p) => [p, frame.locals[p]]),
            ) as Frame['locals'],
            path: label.body[0] ? [activation(label.body[0])] : [],
          })
        }
      }
    }
    return { ...fiber, frames }
  })
  const live = (): Set<string> =>
    new Set(
      fibers
        .filter((f) => !discarded.has(f.id))
        .flatMap((f) =>
          f.frames.flatMap((fr) =>
            fr.path
              .filter((a) => a.instance !== undefined && waiting(a))
              .map((a) => a.instance as string),
          ),
        ),
    )
  let changed = true
  while (changed) {
    changed = false
    const alive = live()
    for (const fiber of fibers) {
      if (
        fiber.kind !== 'handler' ||
        discarded.has(fiber.id) ||
        !fiber.handler ||
        alive.has(fiber.handler.target)
      )
        continue
      discarded.add(fiber.id)
      issues.push({
        fiber: fiber.id,
        kind: fiber.kind,
        frame: 0,
        label: state.fibers.find((f) => f.id === fiber.id)?.frames[0]?.label ?? '',
        depth: null,
        node: null,
        reason: 'target',
      })
      changed = true
    }
  }
  const order = new Map(state.fibers.map((f, i) => [f.id, i]))
  issues.sort((a, b) => (order.get(a.fiber) ?? 0) - (order.get(b.fiber) ?? 0) || a.frame - b.frame)
  if (!issues.length)
    return { state: { ...state, fibers }, issues, restart, discarded: [], restartable }
  const kept = fibers.filter((f) => !discarded.has(f.id))
  const byId = new Map(kept.map((f) => [f.id, f]))
  const alive = live()
  const cleaned = {
    ...state,
    fibers: kept,
    foreground: state.foreground.filter((id) => !discarded.has(id)),
    timers: state.timers.filter((timer) => {
      const fiber = byId.get(timer.fiber)
      return (
        fiber &&
        (timer.instance !== undefined
          ? alive.has(timer.instance)
          : fiber.frames.at(-1)?.path.at(-1)?.wait?.kind === 'delay')
      )
    }),
  }
  const main = kept.find((f) => f.kind === 'main')
  if (main && !cleaned.foreground.includes(main.id))
    throw new Error('Main fiber lost its lock entry')
  return {
    state: cleaned,
    issues,
    restart,
    discarded: state.fibers.filter((f) => discarded.has(f.id)).map((f) => f.id),
    restartable,
  }
}
