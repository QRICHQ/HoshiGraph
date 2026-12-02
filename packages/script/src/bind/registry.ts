/** Structural plugin contract; plugin-sdk can supply compatible data without a dependency. */
import { compilerMessage, type MessageParameters } from '../diagnostics'
import { isJsonValue } from '../ir/json'
import type { JsonValue } from '../ir/types'
import { isIdentifier } from '../parser/patterns'
import { builtinFunctions, coreCommands } from './builtins'

export interface PluginSchemas {
  id: string
  version: string
  commands?: Record<string, CommandSchema>
  modifiers?: Record<string, ModifierSchema>
  tags?: Record<string, TagSchema>
  motions?: string[]
  transitions?: string[]
  functions?: Record<string, FunctionSchema>
}
export interface CommandSchema {
  inline?: boolean
  ai?: { description: string; pitfalls?: string[] }
  waits?: boolean
  foreground?: boolean
  yieldable?: boolean
  flow?: 'next' | 'never' | 'body' | 'select' | 'resolve'
  args?: Record<string, ArgSchema>
  modifiers?: string[]
  body?: 'none' | 'script' | 'clauses' | 'raw'
  parent?: string[]
  items?: { label: 'text' | 'value'; modifiers?: string[] }
  events?: Record<string, { args?: ArgSchema[]; modifiers?: string[] }>
  returns?: ArgSchema
}
export interface ArgSchema {
  default?: JsonValue
  type:
    | 'text'
    | 'string'
    | 'number'
    | 'duration'
    | 'bool'
    | 'color'
    | 'enum'
    | 'asset'
    | 'character'
    | 'attrs'
    | 'motion'
    | 'label'
    | 'shape'
    | 'item'
    | 'expr'
    | 'list'
    | 'transition'
    | 'play'
    | 'screen'
    | 'any'
  positional?: number
  preposition?: 'at' | 'with' | 'to' | 'on' | 'from' | 'in'
  flag?: boolean
  prop?: boolean
  reactive?: boolean
  required?: boolean
  values?: readonly string[]
  kind?: string
  of?: ArgSchema
  wildcard?: boolean
}
export interface ModifierSchema {
  arg: 'none' | 'expr'
}
export interface TagSchema {
  paired: boolean
  arg?: ArgSchema
}
export interface FunctionSchema {
  effect?: 'read' | 'random' | 'write'
  minArgs: number
  maxArgs?: number
}
export interface BindEnvironment {
  registry: SchemaRegistry
  characters: Record<string, { groups: Record<string, string[]>; motions?: string[] }>
  assets?: (kind: string | undefined, name: string) => boolean
}
export interface Registered<T> {
  name: string
  plugin: string
  schema: T
}
export interface SchemaRegistry {
  plugins: ReadonlyMap<string, string>
  commands: ReadonlyMap<string, readonly Registered<CommandSchema>[]>
  modifiers: ReadonlyMap<string, readonly Registered<ModifierSchema>[]>
  tags: ReadonlyMap<string, readonly Registered<TagSchema>[]>
  motions: ReadonlyMap<string, readonly Registered<true>[]>
  transitions: ReadonlyMap<string, readonly Registered<true>[]>
  functions: ReadonlyMap<string, readonly Registered<FunctionSchema>[]>
  problems: readonly RegistryProblem[]
}

export type RegistryProblemCode =
  | 'HS2140'
  | 'HS2141'
  | 'HS2142'
  | 'HS2143'
  | 'HS2144'
  | 'HS2145'
  | 'HS2146'
  | 'HS2147'
  | 'HS2148'
export interface RegistryProblem {
  code: RegistryProblemCode
  message: string
  plugin?: string
}

export function createRegistry(
  plugins: PluginSchemas[],
  aliases: Record<string, string> = {},
): SchemaRegistry {
  const problems: RegistryProblem[] = []
  const report = <K extends RegistryProblemCode>(
    code: K,
    params: MessageParameters<K>,
    plugin?: string,
  ): void => {
    problems.push({
      code,
      message: compilerMessage(code, params),
      ...(plugin === undefined ? {} : { plugin }),
    })
  }
  function checkArg(schema: ArgSchema, name: string, plugin: string): void {
    if (schema.default !== undefined && !isJsonValue(schema.default))
      report('HS2146', { name }, plugin)
    if (schema.of) checkArg(schema.of, `${name}.of`, plugin)
  }
  const versions = new Map<string, string>()
  const commands = new Map<string, Registered<CommandSchema>[]>()
  const modifiers = new Map<string, Registered<ModifierSchema>[]>()
  const tags = new Map<string, Registered<TagSchema>[]>()
  const motions = new Map<string, Registered<true>[]>()
  const transitions = new Map<string, Registered<true>[]>()
  const functions = new Map<string, Registered<FunctionSchema>[]>()
  function add<T>(
    map: Map<string, Registered<T>[]>,
    plugin: PluginSchemas,
    name: string,
    schema: T,
  ): void {
    const full = `${plugin.id}.${name}`
    const entry = { name: full, plugin: plugin.id, schema }
    map.set(full, [entry])
    map.set(name, [...(map.get(name) ?? []), entry])
  }
  for (const plugin of plugins) {
    if (versions.has(plugin.id)) {
      report('HS2140', { plugin: plugin.id }, plugin.id)
      continue
    }
    if (plugin.id === 'core' || !isIdentifier(plugin.id)) {
      report('HS2141', { plugin: plugin.id }, plugin.id)
      continue
    }
    versions.set(plugin.id, plugin.version)
    for (const [name, schema] of Object.entries(plugin.commands ?? {})) {
      if (Object.hasOwn(coreCommands, name)) {
        report('HS2142', { name }, plugin.id)
        continue
      }
      for (const field of ['waits', 'foreground', 'yieldable', 'inline'] as const)
        if (schema[field] !== undefined && typeof schema[field] !== 'boolean')
          report('HS2147', { name: `${plugin.id}.${name}`, field }, plugin.id)
      if (schema.returns) checkArg(schema.returns, `${plugin.id}.${name}.returns`, plugin.id)
      for (const [event, value] of Object.entries(schema.events ?? {}))
        value.args?.forEach((arg, index) => {
          checkArg(arg, `${plugin.id}.${name}.${event}.${index}`, plugin.id)
        })
      for (const [arg, value] of Object.entries(schema.args ?? {})) {
        checkArg(value, `${plugin.id}.${name}.${arg}`, plugin.id)
        if ((value.preposition as string) === 'as')
          report('HS2143', { plugin: plugin.id, command: name, name: arg }, plugin.id)
      }
      add(commands, plugin, name, schema)
    }
    for (const [name, schema] of Object.entries(plugin.modifiers ?? {}))
      add(modifiers, plugin, name, schema)
    for (const [name, schema] of Object.entries(plugin.tags ?? {})) {
      if (schema.arg) checkArg(schema.arg, `${plugin.id}.${name}`, plugin.id)
      add(tags, plugin, name, schema)
    }
    for (const [name, schema] of Object.entries(plugin.functions ?? {})) {
      if (Object.hasOwn(builtinFunctions, name)) {
        report('HS2148', { name, plugin: plugin.id }, plugin.id)
        continue
      }
      if (schema.effect !== undefined && !['read', 'random', 'write'].includes(schema.effect)) {
        report('HS2145', { name: `${plugin.id}.${name}` }, plugin.id)
        continue
      }
      add(functions, plugin, name, schema)
    }
    for (const name of plugin.motions ?? []) add(motions, plugin, name, true)
    for (const name of plugin.transitions ?? []) add(transitions, plugin, name, true)
  }
  for (const [alias, full] of Object.entries(aliases)) {
    const target = commands.get(full)
    if (
      target?.length !== 1 ||
      target[0]?.name !== full ||
      Object.hasOwn(coreCommands, alias) ||
      alias.includes('.')
    )
      report('HS2144', { name: alias, target: full })
    else commands.set(alias, [...target])
  }
  return {
    plugins: versions,
    commands,
    modifiers,
    tags,
    motions,
    transitions,
    functions,
    problems,
  }
}
