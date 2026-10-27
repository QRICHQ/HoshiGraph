/** Argument parsing, dispatch and exit codes (README §1). */
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { LANGUAGE_VERSION } from '@hoshigraph/script'
import { cac } from 'cac'
import { check } from './commands/check'
import { fmt } from './commands/fmt'
import { ids } from './commands/ids'
import { type IO, UsageError } from './io'

export async function main(argv: readonly string[], io: IO): Promise<number> {
  const cli = cac('hoshi')
  cli
    .command('fmt [...paths]', 'Format scripts')
    .option('--check', 'Report files that need formatting without writing')
    .option('--json', 'Print one JSON object')
    .action((paths: string[], options: { check?: boolean; json?: boolean }) =>
      fmt(io, paths, options),
    )
  cli
    .command('check', 'Compile and lint the project, then update lock files')
    .option('--frozen', 'Fail instead of writing lock files that need updating')
    .option('--json', 'Print one JSON object')
    .action((options: { frozen?: boolean; json?: boolean }) => check(io, options))
  cli
    .command('ids <action> [id] [choice]', 'Resolve ambiguous line identities (ids resolve)')
    .option('--json', 'Print one JSON object')
    .action(
      (
        action: string,
        id: string | undefined,
        choice: string | undefined,
        options: { json?: boolean },
      ) => ids(io, action, id, choice, options),
    )
  cli.version(`${RUNTIME_VERSION} (.hoshi ${LANGUAGE_VERSION})`)
  cli.help()
  try {
    cli.parse(['node', 'hoshi', ...argv], { run: false })
    if (cli.options.help || cli.options.version) return 0
    if (!cli.matchedCommand) {
      if (cli.args.length) throw new UsageError(`Unknown command ${cli.args[0]}`)
      cli.outputHelp()
      return 0
    }
    return (await cli.runMatchedCommand()) as number
  } catch (error) {
    if (error instanceof UsageError || (error instanceof Error && error.name === 'CACError')) {
      io.stderr.write(`error: ${error.message}\n`)
      return 2
    }
    io.stderr.write(`internal error: ${error instanceof Error ? error.stack : String(error)}\n`)
    return 2
  }
}
