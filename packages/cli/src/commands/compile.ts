import {
  byDiagnosticSource,
  compileProject,
  discoverFiles,
  type Project,
  readSource,
  writeLocks,
} from '@hoshigraph/project'
import { type CompileResult, print } from '@hoshigraph/script'
import type { AnyDiagnostic, Report } from '../report'

type LockUpdate = CompileResult['locks'][number]
export interface LockAction {
  file: string
  action: 'write' | 'delete'
}
export interface Compiled {
  compile?: CompileResult
  /** Project, registry and compile diagnostics in output order (README §1). */
  diagnostics: AnyDiagnostic[]
  /** Lock write failures or, under --frozen, outdated locks. */
  writes: AnyDiagnostic[]
  locks: LockAction[]
}

/** Compile, then persist changed locks as every compiling command must (contract C5.6). */
export async function compileAndWrite(
  project: Project,
  report: Report,
  options: { frozen?: boolean } = {},
): Promise<Compiled> {
  const { compile, diagnostics } = await compileForReport(project, report)
  if (!compile) return { diagnostics, writes: [], locks: [] }
  await report.snapshot(compile.locks.map((u) => u.path))
  const written = await persist(project.location.root, compile.locks, options)
  return { compile, diagnostics, ...written }
}

export async function compileForReport(
  project: Project,
  report: Report,
  override?: { path: string; text: string },
): Promise<Pick<Compiled, 'diagnostics' | 'compile'>> {
  const result = await compileProject(project, override)
  const problems = project.env.registry.problems.map((p) => ({ ...p, severity: 'error' as const }))
  const diagnostics: AnyDiagnostic[] = [...result.diagnostics, ...problems]
  if (!result.compile) return { diagnostics }
  for (const file of result.compile.files) report.source(file.path, print(file.parse))
  diagnostics.push(...[...result.compile.diagnostics].sort(byDiagnosticSource))
  return { compile: result.compile, diagnostics }
}

export async function persist(
  root: string,
  updates: readonly LockUpdate[],
  options: { frozen?: boolean } = {},
): Promise<{ writes: AnyDiagnostic[]; locks: LockAction[] }> {
  const writes = await writeLocks(root, updates, options)
  const failed = new Set(options.frozen ? [] : writes.map((d) => d.file))
  return {
    writes,
    locks: updates
      .filter((u) => !failed.has(u.path))
      .map((u) => ({ file: u.path, action: u.text === null ? 'delete' : 'write' })),
  }
}

/** Writes can create or delete lock files, so later stages rediscover before reading. */
export async function refresh(
  project: Project,
): Promise<{ project: Project; diagnostics: AnyDiagnostic[] }> {
  const { files, diagnostics } = await discoverFiles(project.location.root)
  return { project: { ...project, files }, diagnostics }
}

export async function readLocks(
  project: Project,
): Promise<{ locks?: { path: string; text: string }[]; diagnostics: AnyDiagnostic[] }> {
  const locks: { path: string; text: string }[] = []
  const diagnostics: AnyDiagnostic[] = []
  for (const file of project.files.locks) {
    const read = await readSource(project.location.root, file)
    diagnostics.push(...read.diagnostics)
    if (read.text !== undefined) locks.push({ path: file, text: read.text })
  }
  return diagnostics.length ? { diagnostics } : { locks, diagnostics }
}

export function lockLines(report: Report, locks: readonly LockAction[]): string {
  return locks
    .map((l) => `${l.action === 'write' ? 'updated' : 'deleted'} ${report.display(l.file)}\n`)
    .join('')
}
