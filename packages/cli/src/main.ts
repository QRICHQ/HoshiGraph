/** Argument parsing, dispatch and exit codes (README §1). */
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { LANGUAGE_VERSION } from '@hoshigraph/script'
import { cac } from 'cac'
import { agents } from './commands/agents'
import { build } from './commands/build'
import { check } from './commands/check'
import { type DevOptions, dev } from './commands/dev'
import { docs } from './commands/docs'
import { fmt } from './commands/fmt'
import { ids } from './commands/ids'
import { newProject } from './commands/new'
import { newPlugin } from './commands/plugin'
import { run } from './commands/run'
import { literalRunOptions, type RunOptions } from './commands/run-options'
import { type VisualOptions, visualResult } from './commands/visual'
import { type IO, UsageError } from './io'
import { printResult } from './report'

export async function main(argv: readonly string[], io: IO): Promise<number> {
  const cli = cac('hoshi')
  cli
    .command('new <dir>', 'Create a game project')
    .option('--no-install', 'Skip dependency installation')
    .action((dir: string, options: { install: boolean }) => newProject(io, dir, options.install))
  cli
    .command('plugin <action> <name>', 'Create a single-file project plugin (plugin new)')
    .option('--template <template>', 'Choose command (default), tag or slot')
    .action((action: string, name: string, options: { template?: string }) =>
      newPlugin(io, action, name, options.template),
    )
  cli
    .command('build', 'Export the game as a static website')
    .option('--out <dir>', 'Write the site to this directory')
    .option('--frozen', 'Fail instead of writing lock files that need updating')
    .action((options: { out?: string; frozen?: boolean }) => {
      // CAC coerces numeric-looking option values; directory names must keep their spelling.
      const index = argv.findIndex((arg) => arg === '--out' || arg.startsWith('--out='))
      const out = argv[index] === '--out' ? argv[index + 1] : argv[index]?.slice('--out='.length)
      return build(io, { ...options, out })
    })
  cli
    .command('dev', 'Play the project in a browser')
    .option('--port <port>', 'Use a port (0 selects an available port)')
    .option('--host', 'Listen on all network interfaces')
    .option('--open', 'Open the browser')
    .action((options: DevOptions) => {
      const port = argv.findIndex((arg) => arg === '--port' || arg.startsWith('--port='))
      return dev(io, {
        ...options,
        ...(port < 0
          ? {}
          : {
              port: argv[port]?.includes('=')
                ? argv[port]?.slice('--port='.length)
                : argv[port + 1],
            }),
      })
    })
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
  cli
    .command('run', 'Run a project without a renderer')
    .option('--headless', 'Run without a renderer')
    .option('--json', 'Print one JSON object')
    .option('--from <label>', 'Start at a parameterless label')
    .option('--preset <name>', 'Start from a saved state preset')
    .option('--choices <choices>', 'Answer with 1-based option numbers')
    .option('--inputs <file>', 'Read answers or a recording')
    .option('--seed <seed>', 'Use a non-negative safe integer seed')
    .option('--record <file>', 'Write a recording')
    .option('--frozen', 'Fail instead of updating locks')
    .action((options: RunOptions) => run(io, literalRunOptions(argv, options)))
  for (const kind of ['layout', 'screenshot'] as const) {
    const cmd = cli
      .command(kind, kind === 'layout' ? 'Inspect the scene layout' : 'Capture the scene as a PNG')
      .option('--at <label>', 'Locate label[:line]')
      .option('--preset <name>', 'Apply a saved preset')
      .option('--choices <choices>', 'One-based option numbers')
      .option('--inputs <file>', 'Read answers or a recording')
      .option('--tick <tick>', 'Absolute recording tick')
      .option('--seed <seed>', 'Random seed')
      .option('--device <device>', '16:9, 4:3, 21:9 or phone')
      .option('--frozen', 'Require current lock files')
      .option('--json', 'Print one JSON object')
    if (kind === 'layout') cmd.option('--no-ui', 'Skip browser measurement')
    else cmd.option('--out <file>', 'Output PNG file')
    cmd.action(async (options: VisualOptions) =>
      printResult(io, await visualResult(io, kind, literalRunOptions(argv, options)), options.json),
    )
  }
  cli
    .command('docs [command]', 'Describe installed plugin commands')
    .option('--json', 'Print one JSON object')
    .action((command: string | undefined, options: { json?: boolean }) =>
      docs(io, command, options),
    )
  cli
    .command('agents <action>', 'Synchronize project instructions (agents sync)')
    .option('--json', 'Print one JSON object')
    .action((action: string, options: { json?: boolean }) =>
      agents(io, action, options.json ?? false),
    )
  cli.command('mcp', 'Serve project tools over MCP stdio').action(async () => {
    const { serveMcp } = await import('./mcp/server')
    return serveMcp(io.cwd)
  })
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
