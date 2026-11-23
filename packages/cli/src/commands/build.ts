import path from 'node:path'
import { buildGame, OutputDirectoryError } from '@hoshigraph/dev-server'
import { type IO, UsageError } from '../io'
import { plural, Report } from '../report'

export async function build(io: IO, options: { out?: string; frozen?: boolean }): Promise<number> {
  if (options.out === '') throw new UsageError('--out requires a directory')
  if (options.frozen !== undefined && typeof options.frozen !== 'boolean')
    throw new UsageError('--frozen does not take a value')
  try {
    const result = await buildGame(io.cwd, {
      ...options,
      warn: (message) => io.stderr.write(`${message}\n`),
    })
    const report = new Report(io, result.root)
    report.add(result.diagnostics)
    io.stdout.write(await report.human())
    if (report.counts()) io.stdout.write(`${report.counts()}\n`)
    if (!result.output) return 1
    const { dir, files, bytes } = result.output
    io.stdout.write(
      `Built ${path.relative(io.cwd, dir) || '.'} (${plural(files, 'file')}, ${bytes} bytes)\n`,
    )
    return 0
  } catch (error) {
    if (error instanceof OutputDirectoryError) throw new UsageError(error.message)
    throw error
  }
}
