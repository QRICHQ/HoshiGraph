import type { ArgSchema, CommandSchema, PluginSchemas } from '@hoshigraph/script'
import type { PluginApi, PluginDefinition, SchemaCollection } from './types'

/** Define an own property so names like __proto__ cannot change the object's prototype. */
function defineEntry<T>(target: Record<string, T>, name: string, value: T): void {
  Object.defineProperty(target, name, { value, enumerable: true })
}

function pick<T, K extends keyof T>(value: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(
    keys
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, Array.isArray(value[key]) ? [...value[key]] : value[key]]),
  ) as Pick<T, K>
}
function arg(value: ArgSchema): ArgSchema {
  return {
    ...pick(value, [
      'type',
      'default',
      'positional',
      'preposition',
      'flag',
      'prop',
      'reactive',
      'required',
      'values',
      'kind',
      'wildcard',
    ]),
    ...(value.of === undefined ? {} : { of: arg(value.of) }),
  }
}
function command(value: CommandSchema): CommandSchema {
  return {
    ...pick(value, ['flow', 'modifiers', 'body', 'parent', 'waits', 'foreground', 'yieldable']),
    ...(value.args === undefined
      ? {}
      : {
          args: Object.fromEntries(
            Object.entries(value.args).map(([name, schema]) => [name, arg(schema)]),
          ),
        }),
    ...(value.items === undefined ? {} : { items: pick(value.items, ['label', 'modifiers']) }),
    ...(value.events === undefined
      ? {}
      : {
          events: Object.fromEntries(
            Object.entries(value.events).map(([name, event]) => [
              name,
              {
                ...pick(event, ['modifiers']),
                ...(event.args === undefined ? {} : { args: event.args.map(arg) }),
              },
            ]),
          ),
        }),
    ...(value.returns === undefined ? {} : { returns: arg(value.returns) }),
  }
}

/** Execute one synchronous setup; only schema data survives the registration window. */
export function collectSchemas(definition: PluginDefinition, version: string): SchemaCollection {
  const schemas: PluginSchemas = { id: definition.id, version }
  let active = true
  let problem: Extract<SchemaCollection, { ok: false }>['problem'] | undefined
  const seen = new Map<keyof PluginApi, Set<string>>()
  function register(registry: keyof PluginApi, name: string, add: () => void): void {
    if (!active) return
    const names = seen.get(registry) ?? new Set<string>()
    if (names.has(name)) {
      problem ??= { kind: 'duplicate', registry, name }
      return
    }
    names.add(name)
    seen.set(registry, names)
    add()
  }
  const api: PluginApi = {
    command: (name, def) =>
      register('command', name, () => {
        schemas.commands ??= {}
        defineEntry(schemas.commands, name, command(def))
      }),
    modifier: (name, def) =>
      register('modifier', name, () => {
        schemas.modifiers ??= {}
        defineEntry(schemas.modifiers, name, pick(def, ['arg']))
      }),
    tag: (name, def) =>
      register('tag', name, () => {
        schemas.tags ??= {}
        defineEntry(schemas.tags, name, {
          ...pick(def, ['paired']),
          ...(def.arg === undefined ? {} : { arg: arg(def.arg) }),
        })
      }),
    motion: (name) =>
      register('motion', name, () => {
        schemas.motions ??= []
        schemas.motions.push(name)
      }),
    transition: (name) =>
      register('transition', name, () => {
        schemas.transitions ??= []
        schemas.transitions.push(name)
      }),
    fn: (name, def) =>
      register('fn', name, () => {
        schemas.functions ??= {}
        defineEntry(schemas.functions, name, pick(def, ['minArgs', 'maxArgs', 'effect']))
      }),
  }
  try {
    const result: unknown = definition.setup(api)
    active = false
    if (
      result !== null &&
      (typeof result === 'object' || typeof result === 'function') &&
      'then' in result &&
      typeof result.then === 'function'
    ) {
      // Assimilate arbitrary thenables and consume rejection before reporting the invalid setup.
      void Promise.resolve(result).catch(() => {})
      return { ok: false, problem: { kind: 'async-setup' } }
    }
  } catch (error) {
    problem = {
      kind: 'setup-threw',
      message: error instanceof Error ? error.message : String(error),
    }
  } finally {
    active = false
  }
  return problem ? { ok: false, problem } : { ok: true, schemas }
}
