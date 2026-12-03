import path from 'node:path'
import { listPresets } from '@hoshigraph/project'
import { type Tool, ToolSchema } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { checkResult } from '../commands/check'
import { compileForReport } from '../commands/compile'
import { docsResult } from '../commands/docs'
import { runResult } from '../commands/run'
import { visualResult } from '../commands/visual'
import { type IO, UsageError } from '../io'
import { type CommandResult, loadProjectReport } from '../report'

type Output = CommandResult['output']

interface ProjectTool {
  description: string
  inputSchema: Tool['inputSchema']
  execute(io: IO, args: unknown): Promise<Output>
}

function tool<T extends z.ZodRawShape>(
  description: string,
  shape: T,
  run: (io: IO, args: z.infer<z.ZodObject<T>>) => Promise<Output>,
): ProjectTool {
  const schema = z.strictObject(shape)
  return {
    description,
    inputSchema: ToolSchema.shape.inputSchema.parse(z.toJSONSchema(schema)),
    execute: (io: IO, args: unknown) => run(io, schema.parse(args)),
  }
}

async function projectInfo(io: IO): Promise<Output> {
  const { project, report } = await loadProjectReport(io)
  if (project)
    report.add(project.env.registry.problems.map((p) => ({ ...p, severity: 'error' as const })))
  const output = { ok: report.ok, diagnostics: await report.json() }
  if (!project || !report.ok) return output
  const root = project.location.root
  const relative = (file: string) => path.relative(root, file).split(path.sep).join('/')
  return {
    ...output,
    root,
    title: project.config.title ?? null,
    id: project.config.id ?? null,
    entry: project.config.entry,
    plugins: project.plugins.map(({ id, package: pkg, version }) => ({
      id,
      package: pkg,
      version,
    })),
    projectPlugins: project.projectPlugins.map(({ id, file }) => ({
      id,
      file: relative(file),
    })),
    logic: (project.logic ?? []).map(relative),
    characters: Object.keys(project.characters).sort(),
    scripts: project.files.scripts,
    presets: await listPresets(root),
  }
}

const visualArgs = {
  at: z.string().optional(),
  preset: z.string().optional(),
  device: z.enum(['16:9', '4:3', '21:9', 'phone']).optional(),
  choices: z.array(z.int().positive()).optional(),
  answers: z.array(z.unknown()).optional(),
  recording: z.record(z.string(), z.unknown()).optional(),
  tick: z.int().nonnegative().optional(),
  seed: z.int().nonnegative().optional(),
}
const definitions = {
  layout: tool(
    'Inspect stage geometry, visible UI slots and safe-area diagnostics at a script position or recording tick.',
    { ...visualArgs, ui: z.boolean().optional() },
    async (io, { seed, tick, ...args }) =>
      (
        await visualResult(
          io,
          'layout',
          { ...args, seed: seed?.toString(), tick: tick?.toString() },
          true,
        )
      ).output,
  ),
  screenshot: tool(
    'Render a PNG at a script position or recording tick. Width scales the image while preserving the device layout.',
    { ...visualArgs, width: z.int().positive().default(1280) },
    async (io, { seed, tick, ...args }) => {
      const { output, image } = await visualResult(
        io,
        'screenshot',
        { ...args, seed: seed?.toString(), tick: tick?.toString() },
        true,
      )
      return image
        ? { ...output, extraContent: [{ type: 'image', mimeType: 'image/png', data: image }] }
        : output
    },
  ),
  project_info: tool(
    'Describe the HoshiGraph project: title, entry label, plugins, script files, characters, logic files and debug presets. Call this first.',
    {},
    projectInfo,
  ),
  list_commands: tool(
    'List the @commands that plugins provide and the expression functions from plugins and logic/. Core syntax (@if, @match, @for, @call, @end, @parallel) is not listed; see AGENTS.md.',
    {},
    async (io) => (await docsResult(io)).output,
  ),
  get_command: tool(
    'Get one plugin command (short name like "show" or "@show", or qualified like "stage.show"): arguments, body kind, items, events and pitfalls. Check this before writing a command you have not used.',
    { name: z.string() },
    async (io, { name }) => (await docsResult(io, name)).output,
  ),
  validate: tool(
    'Check a script before saving it: compiles the whole project with `text` as the content of `file` (a new or existing scripts/**/*.hoshi path). Writes nothing; returns diagnostics with line and column.',
    { file: z.string(), text: z.string() },
    async (io, { file, text }) => {
      if (
        !file.startsWith('scripts/') ||
        !file.endsWith('.hoshi') ||
        file.includes('\\') ||
        file.includes('\0') ||
        file.split('/').some((part) => part === '..')
      )
        throw new UsageError('Expected a project-relative .hoshi file under scripts/')
      const { project, report } = await loadProjectReport(io)
      if (project)
        report.add(
          (await compileForReport(project, report, { path: path.posix.normalize(file), text }))
            .diagnostics,
        )
      return { ok: report.ok, diagnostics: await report.json() }
    },
  ),
  check: tool(
    'Compile and lint the saved project. Updates *.hoshi.lock files like `hoshi check`. Returns diagnostics; ok is false when there are errors.',
    {},
    async (io) => (await checkResult(io)).output,
  ),
  run_headless: tool(
    'Play the game without a browser, like `hoshi run --headless --json`: returns every answered prompt (lines included) with its source position, the outcome (`stop` shows the prompt it is waiting at), the ending and the final state. Lines advance by themselves and an @input with a default submits it; otherwise it stops at the first prompt left without an answer. Give `choices` (one-based numbers of the open options) or `answers` to go further. Like `check`, it updates *.hoshi.lock files.',
    {
      from: z.string().describe('Start at this label instead of the entry.').optional(),
      choices: z
        .array(z.int().positive())
        .describe('One-based option numbers, one per choice in order, e.g. [1, 2].')
        .optional(),
      answers: z
        .array(z.unknown())
        .describe(
          'Answers in order, instead of choices: {option: zeroBasedIndex}, {input: {kind: "text", value: "Yu"}}, {emit: {name, args: []}} or {wait: ticks | "next"}.',
        )
        .optional(),
      seed: z
        .int()
        .nonnegative()
        .describe('Random seed; same seed and answers give the same play.')
        .optional(),
      preset: z.string().describe('Apply .hoshi/presets/<name>.yaml before playing.').optional(),
    },
    async (io, { seed, ...options }) => {
      const result = await runResult(io, {
        ...options,
        headless: true,
        seed: seed?.toString(),
      })
      return result.output
    },
  ),
}

export const projectTools: ReadonlyMap<string, ProjectTool> = new Map(Object.entries(definitions))
