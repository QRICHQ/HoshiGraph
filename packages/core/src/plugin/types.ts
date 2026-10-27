import type {
  CommandSchema,
  FunctionSchema,
  ModifierSchema,
  PluginSchemas,
  TagSchema,
} from '@hoshigraph/script'

export type CommandDefinition = CommandSchema
export type ModifierDefinition = ModifierSchema
export type TagDefinition = TagSchema
export type MotionDefinition = Readonly<Record<string, unknown>>
export type TransitionDefinition = Readonly<Record<string, unknown>>
export interface FunctionDefinition extends FunctionSchema {
  call: (...args: never[]) => unknown
}
export interface PluginApi {
  command(name: string, def: CommandDefinition): void
  modifier(name: string, def: ModifierDefinition): void
  tag(name: string, def: TagDefinition): void
  motion(name: string, def: MotionDefinition): void
  transition(name: string, def: TransitionDefinition): void
  fn(name: string, def: FunctionDefinition): void
}
export interface PluginDefinition {
  id: string
  setup(api: PluginApi): void
}
export type SchemaCollection =
  | { ok: true; schemas: PluginSchemas }
  | {
      ok: false
      problem:
        | { kind: 'async-setup' }
        | { kind: 'setup-threw'; message: string }
        | { kind: 'duplicate'; registry: keyof PluginApi; name: string }
    }
export function isPluginDefinition(value: unknown): value is PluginDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'setup' in value &&
    typeof value.setup === 'function'
  )
}
