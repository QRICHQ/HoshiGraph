import { createInterface } from 'node:readline'
import { loadProject, type Project } from '@hoshigraph/project'
import { type Ambiguity, resolveAmbiguity } from '@hoshigraph/script'
import { type IO, UsageError } from '../io'
import { type AnyDiagnostic, plural, Report, width, writeJson } from '../report'
import { compileAndWrite, type LockAction, lockLines, persist, readLocks, refresh } from './compile'

/** Any input of another length can never be an ID (contract C5.5). */
const NEW = 'new'

export async function ids(
  io: IO,
  action: string,
  id: string | undefined,
  choice: string | undefined,
  options: { json?: boolean },
): Promise<number> {
  if (action !== 'resolve')
    throw new UsageError(`Unknown ids subcommand ${action}; expected resolve`)
  if (id !== undefined && choice === undefined)
    throw new UsageError(`Expected hoshi ids resolve <id> <candidate|${NEW}>`)
  const loaded = await loadProject(io.cwd)
  const report = new Report(io, loaded.location?.root)
  report.add(loaded.diagnostics)
  const session = loaded.project ? new Session(loaded.project, report) : undefined
  const ambiguities = await session?.compile()
  if (!session || !ambiguities) return finish(io, report, session, options)

  if (id !== undefined && choice !== undefined) {
    const ok = await session.resolve(id, choice === NEW ? null : choice)
    // Report the state after the choice, not the warnings about the line just resolved.
    if (ok) await session.compile()
    const line =
      choice === NEW ? `kept ${id} as a new line` : `${id} is now ${choice}, the earlier line`
    return finish(io, report, session, options, {}, ok ? `${line}\n` : '')
  }
  if (options.json) {
    const list = await Promise.all(
      ambiguities.map(async (a) => ({
        id: a.id,
        file: a.file,
        line: (await report.position(a.file, a.src.s))?.line,
        label: a.label,
        ...(a.text === undefined ? {} : { text: a.text }),
        candidates: a.candidates,
      })),
    )
    return finish(io, report, session, options, { ambiguities: list })
  }
  if (!ambiguities.length) return finish(io, report, session, options, {}, 'No ambiguous lines\n')
  if (!io.stdin.isTTY) {
    const list = await Promise.all(ambiguities.map((a) => describe(report, a)))
    await finish(io, report, session, options, {}, list.map((block) => `${block}\n\n`).join(''))
    throw new UsageError(
      `hoshi ids resolve needs a terminal to ask; run hoshi ids resolve <id> <candidate|${NEW}>`,
    )
  }
  return interact(io, report, session, ambiguities)
}

/** Every answer is written at once, so quitting midway keeps earlier choices. */
async function interact(
  io: IO,
  report: Report,
  session: Session,
  first: Ambiguity[],
): Promise<number> {
  io.stdout.write(`${plural(first.length, 'ambiguous line')}\n\n`)
  const lines = createInterface({ input: io.stdin, crlfDelay: Number.POSITIVE_INFINITY })
  const input = lines[Symbol.asyncIterator]()
  const skipped = new Set<string>()
  let resolved = 0
  let pending: Ambiguity[] | undefined = first
  try {
    for (;;) {
      const next = pending.find((a) => !skipped.has(a.id))
      if (!next) break
      io.stdout.write(`${await describe(report, next)}\n`)
      const range = next.candidates.length === 1 ? '1' : `1-${next.candidates.length}`
      let answer: string | undefined
      for (;;) {
        io.stdout.write(`Which earlier line is this? [${range}/n/s/q] `)
        const read = await input.next()
        answer = read.done ? undefined : String(read.value).trim().toLowerCase()
        if (answer === undefined || ['n', 's', 'q'].includes(answer)) break
        const index = /^\d+$/.test(answer) ? Number(answer) : 0
        if (index >= 1 && index <= next.candidates.length) break
        io.stdout.write(`Please answer ${range}, n, s or q.\n`)
      }
      if (answer === undefined || answer === 'q') break
      io.stdout.write('\n')
      if (answer === 's') {
        skipped.add(next.id)
        continue
      }
      const candidate = answer === 'n' ? null : (next.candidates[Number(answer) - 1]?.id ?? null)
      if (!(await session.resolve(next.id, candidate))) break
      resolved++
      pending = await session.compile()
      if (!pending) break
    }
  } finally {
    lines.close()
  }
  return finish(io, report, session, {}, {}, `Resolved ${resolved}, skipped ${skipped.size}\n`)
}

/** Recompiling after each write keeps later questions current (D95). */
class Session {
  readonly locks = new Map<string, LockAction>()
  /** Diagnostics of the latest compile only: earlier ones may describe lines resolved since. */
  current: AnyDiagnostic[] = []
  constructor(
    private project: Project,
    private readonly report: Report,
  ) {}

  /** Undefined when compilation failed or produced no identity report. */
  async compile(): Promise<Ambiguity[] | undefined> {
    const compiled = await compileAndWrite(this.project, this.report)
    this.current = compiled.diagnostics
    this.record(compiled.locks)
    this.report.add(compiled.writes)
    await this.refresh()
    return compiled.compile?.ids?.ambiguities
  }
  async resolve(id: string, candidate: string | null): Promise<boolean> {
    const read = await readLocks(this.project)
    this.report.add(read.diagnostics)
    if (!read.locks) return false
    for (const lock of read.locks) this.report.source(lock.path, lock.text)
    const result = resolveAmbiguity(read.locks, { id, candidate })
    this.report.add(result.diagnostics)
    if (!result.locks.length) return !result.diagnostics.some((d) => d.severity === 'error')
    const written = await persist(this.project.location.root, result.locks)
    this.report.add(written.writes)
    this.record(written.locks)
    await this.refresh()
    return !written.writes.length
  }
  private async refresh(): Promise<void> {
    const refreshed = await refresh(this.project)
    this.project = refreshed.project
    this.report.add(refreshed.diagnostics)
  }
  private record(locks: readonly LockAction[]): void {
    for (const lock of locks) this.locks.set(lock.file, lock)
  }
}

async function describe(report: Report, a: Ambiguity): Promise<string> {
  const at = await report.position(a.file, a.src.s)
  const where = `${report.display(a.file)}${at ? `:${at.line}` : ''}`
  const labels = Math.max(...a.candidates.map((c) => width(c.label)))
  return [
    `${report.paint('bold', where)}${report.paint('dim', ` · ${a.label}`)}`,
    `  ${a.text ?? ''}  ${report.paint('dim', `(new ID ${a.id})`)}`,
    '',
    ...a.candidates.map(
      (c, i) =>
        `  ${i + 1}) ${c.id}  ${c.label}${' '.repeat(labels - width(c.label))}  ${c.text ?? ''}`,
    ),
    `  n) a new line, keep ${a.id}`,
    '  s) skip   q) quit',
  ].join('\n')
}

async function finish(
  io: IO,
  report: Report,
  session: Session | undefined,
  options: { json?: boolean },
  fields: Record<string, unknown> = {},
  message = '',
): Promise<number> {
  const locks = [...(session?.locks.values() ?? [])]
  report.add(session?.current ?? [])
  if (options.json)
    writeJson(io, { ok: report.ok, diagnostics: await report.json(), locks, ...fields })
  else io.stdout.write(`${await report.human()}${lockLines(report, locks)}${message}`)
  return report.ok ? 0 : 1
}
