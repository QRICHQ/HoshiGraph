import {
  type DriveResult,
  isDecision,
  type ReplayResult,
  RuntimeError,
  type Vm,
} from '@hoshigraph/core'
import type { IRNode, IRProgram, SrcRef } from '@hoshigraph/script'
import type { IO } from '../io'
import { type Report, writeJson } from '../report'

export type RunResult = Omit<DriveResult, 'outcome'> & {
  outcome: DriveResult['outcome'] | 'diverged'
}

function sourcePosition(program: IRProgram, src: SrcRef | undefined) {
  return src ? { file: program.files[src.f], range: { start: src.s, end: src.e } } : {}
}

export async function reportRun(
  io: IO,
  report: Report,
  program: IRProgram,
  vm: Vm | null,
  result: RunResult,
  json: boolean,
  replay?: Omit<ReplayResult, 'vm' | 'ok'>,
): Promise<number> {
  const sources = new Map<string, SrcRef>()
  function walk(nodes: IRNode[]): void {
    for (const node of nodes) {
      sources.set(node.id, node.src)
      walk(node.body ?? [])
      for (const child of [
        ...(node.items ?? []),
        ...(node.branches ?? []),
        ...(node.handlers ?? []),
      ])
        walk(child.body)
    }
  }
  for (const label of Object.values(program.labels)) walk(label.body)
  async function at(id: string) {
    const src = sources.get(id)
    const file = src && program.files[src.f]
    if (!src || !file) throw new Error(`Missing source for node ${id}`)
    const position = await report.position(file, src.s)
    if (!position) throw new Error(`Missing source text for ${file}`)
    return { file, line: position.line }
  }
  const waiting = vm?.waiting()
  const src = result.diagnostic?.src ?? waiting?.node?.src
  if (result.diagnostic)
    report.add([{ ...result.diagnostic, severity: 'error', ...sourcePosition(program, src) }])
  const where = `${result.site?.label ?? waiting?.label ?? '(unknown label)'}, node ${result.site?.node.id ?? waiting?.node?.id ?? '(none)'}, tick ${result.tick}`
  const failure =
    result.reason === 'invalid-answer'
      ? new RuntimeError('HS6048', { where })
      : result.outcome === 'stuck'
        ? new RuntimeError('HS6046', { where })
        : result.outcome === 'limit'
          ? new RuntimeError('HS6047', { where })
          : replay?.divergence
            ? new RuntimeError('HS6049', replay.divergence)
            : undefined
  if (failure)
    report.add([
      {
        code: failure.code,
        message: failure.message,
        severity: 'error',
        ...sourcePosition(program, src),
      },
    ])
  let site = result.site
  if (!site && vm?.status === 'running' && result.outcome !== 'error') {
    try {
      site = vm.prompt() ?? undefined
    } catch (error) {
      if (!(error instanceof RuntimeError)) throw error
      report.add([
        {
          code: error.code,
          message: error.message,
          severity: 'error',
          ...sourcePosition(program, src),
        },
      ])
    }
  }
  const stop =
    site && isDecision(site)
      ? { label: site.label, at: await at(site.node.id), prompt: site.prompt }
      : null
  const transcript = await Promise.all(
    result.transcript.map(async (entry) => ({ ...entry, at: await at(entry.id) })),
  )
  const output = {
    ok: report.ok,
    diagnostics: await report.json(),
    outcome: result.outcome,
    ...(result.ending === undefined ? {} : { ending: result.ending }),
    tick: result.tick,
    stop,
    transcript,
    state: vm
      ? { vars: vm.state.vars, persistent: vm.persistent.vars, slices: vm.state.slices }
      : null,
    ...(replay ? { replay } : {}),
  }
  if (json) writeJson(io, output)
  else {
    io.stdout.write(await report.human())
    for (const entry of transcript) {
      const answer =
        entry.input?.kind === 'action' ? entry.input.name : JSON.stringify(entry.answer)
      io.stdout.write(
        `${report.display(entry.at.file)}:${entry.at.line}  ${entry.kind ?? entry.op}  ${JSON.stringify(entry.show)}  → ${answer}\n`,
      )
    }
    if (stop) {
      io.stdout.write(
        `Stopped at ${stop.label} (${report.display(stop.at.file)}:${stop.at.line})\n`,
      )
      for (const [i, option] of (stop.prompt?.options ?? []).entries())
        io.stdout.write(
          `  ${i + 1}. ${typeof option.label === 'string' ? option.label : JSON.stringify(option.label)}\n`,
        )
    }
    io.stdout.write(
      `${result.outcome}${result.ending ? `: ${result.ending}` : ''}${result.reason ? ` (${result.reason === 'driver' ? 'answers exhausted' : result.reason})` : ''} at tick ${result.tick}\n`,
    )
  }
  return report.ok ? 0 : 1
}
