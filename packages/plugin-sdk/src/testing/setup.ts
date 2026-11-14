import {
  type CharacterDefinition,
  createPluginHost,
  type JsonObject,
  type PluginDefinition,
  type PluginRuntime,
  type VmOptions,
} from '@hoshigraph/core'
import {
  type BindEnvironment,
  compile,
  createRegistry,
  LineIndex,
  type PluginSchemas,
} from '@hoshigraph/script'

export type TestPlugin =
  | PluginDefinition
  | {
      definition: PluginDefinition
      version?: string
      dependsOn?: string[]
      optionalDependsOn?: string[]
      provides?: string[]
    }
export interface HeadlessSetup {
  script: string | { path: string; text: string }[]
  plugins: TestPlugin[]
  characters?: BindEnvironment['characters'] & VmOptions['characters']
  definitions?: Record<string, CharacterDefinition>
  data?: JsonObject
  entry?: string
  seed?: number
  settings?: JsonObject
  persistent?: VmOptions['persistent']
  read?: string[]
  rollback?: number
  dev?: boolean
}
export function prepare(
  setup: HeadlessSetup,
  collected?: (runtime: PluginRuntime) => void,
): VmOptions {
  const host = createPluginHost(),
    schemas: PluginSchemas[] = [],
    problems: string[] = []
  for (const plugin of setup.plugins) {
    const { definition, ...meta } = 'definition' in plugin ? plugin : { definition: plugin }
    const registered = host.register(definition, { ...meta, version: meta.version ?? '0.0.0' })
    if (!registered.ok)
      problems.push(`plugin ${definition.id}: ${JSON.stringify(registered.problem)}`)
    else {
      schemas.push(registered.schemas)
      for (const issue of registered.issues)
        problems.push(`plugin ${definition.id}: ${JSON.stringify(issue)}`)
    }
  }
  const files =
    typeof setup.script === 'string' ? [{ path: 'main.hoshi', text: setup.script }] : setup.script
  const entry = setup.entry ?? 'start',
    registry = createRegistry(schemas)
  const result = compile({ files, env: { registry, characters: setup.characters ?? {} }, entry })
  for (const problem of result.problems)
    problems.push(`plugin ${problem.plugin ?? '<registry>'}: ${problem.code} ${problem.message}`)
  for (const diagnostic of result.diagnostics.filter((d) => d.severity === 'error')) {
    const text = files.find((f) => f.path === diagnostic.file)?.text ?? ''
    const pos = new LineIndex(text).positionAt(diagnostic.range.start)
    problems.push(
      `${diagnostic.file}:${pos.line + 1}:${pos.character + 1} ${diagnostic.code} ${diagnostic.message}`,
    )
  }
  if (problems.length) throw new Error(problems.join('\n'))
  if (!result.program) throw new Error('Compilation produced no program')
  const runtime = host.runtime()
  collected?.(runtime)
  return {
    program: result.program,
    commands: runtime.commands,
    functions: runtime.functions,
    slices: runtime.slices,
    entry,
    seed: setup.seed ?? 0,
    dev: setup.dev ?? true,
    data: setup.data,
    characters: setup.characters,
    settings: setup.settings,
    persistent: setup.persistent,
    read: setup.read,
    rollback: setup.rollback,
  }
}
