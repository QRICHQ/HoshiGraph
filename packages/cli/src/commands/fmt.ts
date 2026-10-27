import path from 'node:path'
import { discoverFiles, findProject, readSource, writeSource } from '@hoshigraph/project'
import { format } from '@hoshigraph/script'
import { type IO, UsageError } from '../io'
import { plural, Report, writeJson } from '../report'

/** Configuration and plugins are never loaded: formatting must work while they are broken (D86). */
export async function fmt(
  io: IO,
  paths: readonly string[],
  options: { check?: boolean; json?: boolean },
): Promise<number> {
  const found = await findProject(io.cwd)
  const report = new Report(io, found.location?.root)
  report.add(found.diagnostics)
  const changed: string[] = []
  let total = 0
  if (found.location) {
    const { root } = found.location
    const discovered = await discoverFiles(root)
    report.add(discovered.diagnostics)
    const targets = select(io.cwd, root, discovered.files.scripts, paths)
    total = targets.length
    for (const file of targets) {
      const source = await readSource(root, file)
      report.add(source.diagnostics)
      if (source.text === undefined) continue
      const result = format(source.text)
      report.source(file, source.text)
      report.add(result.diagnostics.map((d) => ({ ...d, file })))
      if (result.text === source.text) continue
      if (!options.check) {
        const failed = await writeSource(root, file, result.text)
        report.add(failed)
        if (failed.length) continue
      }
      changed.push(file)
    }
  }
  const ok = report.ok && !(options.check && changed.length)
  if (options.json) writeJson(io, { ok, diagnostics: await report.json(), files: changed })
  else {
    const files = plural(changed.length, 'file')
    const summary = !found.location
      ? report.counts()
      : !changed.length
        ? report.paint('green', `${plural(total, 'file')} already formatted`)
        : options.check
          ? `${files} ${changed.length === 1 ? 'needs' : 'need'} formatting`
          : `Formatted ${files}`
    io.stdout.write(
      `${await report.human()}${changed.map((file) => `${report.display(file)}\n`).join('')}${summary}\n`,
    )
  }
  return ok ? 0 : 1
}

/** Arguments narrow the discovered set; they never add files discovery would skip. */
function select(
  cwd: string,
  root: string,
  scripts: readonly string[],
  paths: readonly string[],
): string[] {
  if (!paths.length) return [...scripts]
  const selected = new Set<string>()
  for (const arg of paths) {
    const relative = path.relative(root, path.resolve(cwd, arg)).split(path.sep).join('/')
    if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative))
      throw new UsageError(`${arg} is outside the project`)
    const matches = scripts.filter(
      (file) => !relative || file === relative || file.startsWith(`${relative}/`),
    )
    if (!matches.length) throw new UsageError(`${arg} matches no script under scripts/`)
    for (const file of matches) selected.add(file)
  }
  return scripts.filter((file) => selected.has(file))
}
