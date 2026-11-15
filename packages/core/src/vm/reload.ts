import { type IRNode, type IRProgram, renameLabel } from '@hoshigraph/script'
import { sourceLocation } from './debug'
import { activation, childList, locate } from './path'
import type { LoadReport, SaveData } from './save'
import { copy, type ReadonlyJson, type VmOptions } from './state'
import { Vm } from './vm'

export interface ReloadReport {
  how: 'exact' | 'successor' | 'label-restart' | 'full-restart'
  reason: string
  at: { label: string; file: string; line?: number; col?: number } | null
  load: LoadReport
}

function containsNode(nodes: IRNode[], id: string): boolean {
  return nodes.some(
    (node) =>
      node.id === id ||
      containsNode(node.body ?? [], id) ||
      [...(node.items ?? []), ...(node.branches ?? []), ...(node.handlers ?? [])].some((child) =>
        containsNode(child.body, id),
      ),
  )
}

/** Resolve against old siblings only; neither text matching nor tombstones can move the PC. */
function successor(
  old: IRProgram,
  next: IRProgram,
  save: ReadonlyJson<SaveData>,
  report: LoadReport,
): SaveData | null {
  const main = save.state.fibers.find((fiber) => fiber.kind === 'main')
  const frame = main?.frames.at(-1)
  const act = frame?.path.at(-1)
  if (!main || !frame || !act) return null
  if (Object.values(next.labels).some((label) => containsNode(label.body, act.node))) return null
  const issues = report.issues.filter((issue) => issue.fiber === main.id)
  if (
    issues.length !== 1 ||
    issues[0]?.reason !== 'node' ||
    issues[0].frame !== main.frames.length - 1 ||
    issues[0].depth !== frame.path.length - 1
  )
    return null
  const label = renameLabel(frame.label, (name) => Object.hasOwn(next.labels, name), next.renames)
  let list = next.labels[label]?.body
  if (!list) return null
  for (const parent of frame.path.slice(0, -1)) {
    const node: IRNode | undefined = list.find(
      (node) => node.id === parent.node && node.sig === parent.sig,
    )
    if (!node || parent.wait?.kind !== 'child') return null
    list = childList(node, parent.wait.slot)
    if (!list) return null
  }
  let oldList: IRNode[]
  try {
    oldList = locate(old, frame).list
  } catch {
    // A migration can replace the old position; no old sibling evidence remains in that case.
    return null
  }
  const later = oldList.slice(oldList.findIndex((node) => node.id === act.node) + 1)
  const node = later
    .map((old) => list?.find((node) => node.id === old.id))
    .find((node) => node !== undefined)
  const patched = copy(save) as SaveData
  const target = patched.state.fibers.find((fiber) => fiber.id === main.id)?.frames.at(-1)
  if (!target) return null
  target.label = label
  target.path.pop()
  if (node) target.path.push(activation(node))
  // No successor: the enclosing child has finished; its normal continuation runs next tick.
  patched.state.timers = patched.state.timers.filter(
    (timer) =>
      timer.fiber !== main.id || (timer.instance !== undefined && timer.instance !== act.instance),
  )
  return patched
}

/** Deterministic hot-reload policy over the ordinary load path (D165). */
export function reloadVm(
  old: IRProgram,
  options: VmOptions,
  save: ReadonlyJson<SaveData>,
  sourceLines: Record<string, number[]> = {},
  factory: Pick<typeof Vm, 'start' | 'load'> = Vm,
): { vm: Vm; report: ReloadReport } {
  let migrated = save
  const opts = {
    ...options,
    keepDeletedVars: true,
    deferExecution: true,
    ...(options.migrate
      ? {
          migrate: (data: SaveData, version: string) => {
            migrated = options.migrate?.(data, version) ?? data
            return migrated as SaveData
          },
        }
      : {}),
  }
  const loaded = factory.load(opts, save)
  let vm: Vm
  let how: ReloadReport['how'] = 'exact'
  let reason = 'All execution positions resolved exactly'
  if (loaded.kind === 'resumed') vm = loaded.vm
  else {
    const patched = successor(old, options.program, migrated, loaded.report)
    if (patched && loaded.report.migrated && options.game) patched.game = copy(options.game)
    const retry = patched ? factory.load({ ...opts, migrate: undefined }, patched) : null
    if (retry?.kind === 'resumed' || retry?.restart) {
      vm = retry.kind === 'resumed' ? retry.vm : (retry.restart as () => Vm)()
      how = 'successor'
      reason =
        'The current node was deleted; resumed before its next surviving old sibling or completed its container'
    } else if (loaded.restart) {
      vm = loaded.restart()
      how = loaded.report.restart ? 'label-restart' : 'exact'
      reason = loaded.report.restart
        ? 'Execution structure changed; restarted the first unresolved label and discarded unresolved auxiliary fibers'
        : 'Main execution position resolved exactly; discarded unresolved auxiliary fibers'
    } else {
      vm = factory.start({ ...options, keepDeletedVars: false })
      how = 'full-restart'
      reason =
        'The active label or its required parameters no longer exist; restarted the entry label'
    }
  }
  if (vm.diagnostic) {
    const failure = vm.diagnostic
    vm.dispose()
    vm = factory.start({ ...options, keepDeletedVars: false })
    how = 'full-restart'
    reason = `Restoring plugin instances failed: ${failure.code}: ${failure.message}; restarted the entry label`
  }
  const frame = vm.state.fibers.find((fiber) => fiber.kind === 'main')?.frames.at(-1)
  const src = frame?.path.length
    ? locate(options.program, frame).node.src
    : frame
      ? options.program.labels[frame.label]?.src
      : undefined
  return {
    vm,
    report: {
      how,
      reason,
      at:
        frame && src
          ? {
              label: frame.label,
              file: options.program.files[src.f] ?? '<unknown>',
              ...(sourceLines[options.program.files[src.f] ?? '']
                ? {
                    line: sourceLocation(options.program, src, sourceLines).line,
                    col: sourceLocation(options.program, src, sourceLines).col,
                  }
                : {}),
            }
          : null,
      load: loaded.report,
    },
  }
}
