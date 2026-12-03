import { isIdentifier, type JsonValue, type PluginSchemas } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import { isJsonValue } from '../expr/values'
import type { Motion, SettingDefinition, ViewDefinition } from '../render/types'
import { copy, deepFreeze } from '../vm/state'
import { runAs } from './acting'
import { motionProblem, settingProblem } from './render-validation'
import { arg, command, defineEntry, pick } from './schema'
import type {
  CommandDefinition,
  DefinitionProblem,
  FunctionDefinition,
  PluginApi,
  PluginHost,
  PluginRuntime,
  RegistryKind,
  ServiceIssue,
} from './types'

function wrap<T extends (...args: never[]) => unknown>(
  plugin: string,
  original: T,
  receiver: object,
): T {
  return function (this: unknown, ...args: Parameters<T>) {
    return runAs(plugin, () => original.apply(receiver, args))
  } as T
}
function unavailable<T extends object>(service: string): T {
  return new Proxy(Object.freeze({}), {
    get: () => () => {
      throw new RuntimeError('HS6042', { service })
    },
  }) as T
}

export function createPluginHost(): PluginHost {
  const attempted = new Set<string>()
  const services = new Map<string, { provider: string; value: object }>()
  const registrations: PluginRuntime[] = []
  let runtime: PluginRuntime | undefined
  return {
    register(definition, meta) {
      if (runtime) throw new Error('Cannot register after runtime()')
      const { id } = definition
      if (attempted.has(id)) return { ok: false, problem: { kind: 'duplicate-plugin' } }
      attempted.add(id)
      const schemas: PluginSchemas = { id, version: meta.version }
      const commands: Record<string, CommandDefinition> = {}
      const functions: Record<string, FunctionDefinition> = {}
      const slices: Record<string, { initial: JsonValue; owner: string }> = {}
      const views: Record<string, ViewDefinition> = {}
      const slots: Record<string, { component: unknown; owner: string }> = {}
      const settings: Record<string, SettingDefinition & { owner: string }> = {}
      const motions: Record<string, Motion & { owner: string }> = {}
      const provided = new Map<string, { provider: string; value: object }>()
      const issues: ServiceIssue[] = []
      let active = true
      let problem: DefinitionProblem | undefined
      const seen = new Map<RegistryKind, Set<string>>()
      function register(registry: RegistryKind, name: string, add: () => void): void {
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
      function invalid(registry: RegistryKind, name: string, reason: string): void {
        problem ??= { kind: 'invalid', registry, name, reason }
      }
      function use<T extends object>(name: string, optional: boolean): T | undefined {
        const service = provided.get(name) ?? services.get(name)
        if (!service) {
          if (active && !optional) issues.push({ kind: 'missing', service: name })
        } else if (
          meta.dependsOn?.includes(service.provider) ||
          (optional && meta.optionalDependsOn?.includes(service.provider))
        )
          return service.value as T
        else if (active)
          issues.push({ kind: 'undeclared-use', service: name, provider: service.provider })
        return optional ? undefined : unavailable<T>(name)
      }
      const api: PluginApi = {
        ui: Object.freeze({
          slot: (name: string, component: unknown) =>
            register('slot', name, () => {
              if (typeof name !== 'string' || !/^[A-Za-z_][\w-]*\.[A-Za-z_][\w-]*$/.test(name)) {
                invalid('slot', name, 'name must have the form <layer>.<id>')
                return
              }
              if (registrations.some((r) => Object.hasOwn(r.slots, name))) {
                problem ??= { kind: 'duplicate', registry: 'slot', name }
                return
              }
              defineEntry(slots, name, Object.freeze({ component, owner: id }))
            }),
        }),
        view: (def) =>
          register('view', id, () => {
            if (!def || typeof def !== 'object' || Array.isArray(def)) {
              invalid('view', id, 'definition must be an object')
              return
            }
            const entry: ViewDefinition = {}
            for (const key of ['stage', 'screen', 'audio', 'ui', 'effect'] as const) {
              if (!(key in def)) continue
              const callback = def[key]
              if (typeof callback !== 'function') {
                invalid('view', id, `${key} must be a function`)
                return
              }
              Object.defineProperty(entry, key, {
                enumerable: true,
                value: wrap(id, callback, def),
              })
            }
            defineEntry(views, id, Object.freeze(entry))
          }),
        setting: (name, def) =>
          register('setting', name, () => {
            if (registrations.some((r) => Object.hasOwn(r.settings, name))) {
              problem ??= { kind: 'duplicate', registry: 'setting', name }
              return
            }
            const reason = settingProblem(def)
            if (reason) {
              invalid('setting', name, reason)
              return
            }
            defineEntry(settings, name, deepFreeze({ ...copy(def), owner: id }))
          }),
        command: (name, def) =>
          register('command', name, () => {
            if ('prompt' in def && def.foreground !== true) {
              invalid('command', name, 'prompt requires foreground to be true')
              return
            }
            const projected = command(def)
            const entry: CommandDefinition = { ...projected }
            for (const key of ['run', 'wake', 'cancel', 'mount', 'unmount', 'prompt'] as const) {
              if (!(key in def)) continue
              const callback = def[key]
              if (typeof callback !== 'function') {
                invalid('command', name, `${key} must be a function`)
                return
              }
              Object.defineProperty(entry, key, {
                enumerable: true,
                value: wrap(id, callback, def),
              })
            }
            schemas.commands ??= {}
            defineEntry(schemas.commands, name, projected)
            defineEntry(commands, `${id}.${name}`, Object.freeze(entry))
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
        motion: (name, def) =>
          register('motion', name, () => {
            const reason = motionProblem(def)
            if (reason) {
              invalid('motion', name, reason)
              return
            }
            schemas.motions ??= []
            schemas.motions.push(name)
            if (typeof def.sample === 'function') {
              const motion = def as Motion
              defineEntry(
                motions,
                `${id}.${name}`,
                deepFreeze({
                  ...pick(motion, ['duration', 'loop']),
                  ...(motion.params === undefined ? {} : { params: copy(motion.params) }),
                  sample: wrap(id, motion.sample, def),
                  owner: id,
                }),
              )
            }
          }),
        transition: (name) =>
          register('transition', name, () => {
            schemas.transitions ??= []
            schemas.transitions.push(name)
          }),
        fn: (name, def) =>
          register('fn', name, () => {
            if (typeof def.call !== 'function') {
              invalid('fn', name, 'call must be a function')
              return
            }
            const projected = pick(def, ['minArgs', 'maxArgs', 'effect'])
            schemas.functions ??= {}
            defineEntry(schemas.functions, name, projected)
            defineEntry(
              functions,
              name,
              Object.freeze({ ...projected, call: wrap(id, def.call, def) }),
            )
          }),
        slice: (name, def) =>
          register('slice', name, () => {
            if (
              name !== id &&
              !(name.startsWith(`${id}.`) && isIdentifier(name.slice(id.length + 1)))
            ) {
              invalid(
                'slice',
                name,
                'name must be the plugin id or plugin id followed by one identifier',
              )
              return
            }
            if (!isJsonValue(def.initial)) {
              invalid('slice', name, 'initial must be a JSON value')
              return
            }
            defineEntry(slices, name, deepFreeze({ initial: copy(def.initial), owner: id }))
          }),
        provide: (name, service) =>
          register('provide', name, () => {
            if (service === null || typeof service !== 'object' || Array.isArray(service)) {
              invalid('provide', name, 'service must be a non-null, non-array object')
              return
            }
            if (!meta.provides?.includes(name)) {
              issues.push({ kind: 'undeclared-provide', service: name })
              return
            }
            const existing = services.get(name)
            if (existing) {
              issues.push({
                kind: 'duplicate-provider',
                service: name,
                provider: existing.provider,
              })
              return
            }
            const value: Record<string, unknown> = {}
            for (const key of Reflect.ownKeys(service)) {
              if (!Object.prototype.propertyIsEnumerable.call(service, key)) continue
              const member = Reflect.get(service, key)
              Object.defineProperty(value, key, {
                enumerable: true,
                value: typeof member === 'function' ? wrap(id, member, service) : member,
              })
            }
            provided.set(name, { provider: id, value: Object.freeze(value) })
          }),
        use: <T extends object>(name: string) => use<T>(name, false) as T,
        useOptional: <T extends object>(name: string) => use<T>(name, true),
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
      if (problem) return { ok: false, problem }
      for (const name of meta.provides ?? [])
        if (!provided.has(name)) issues.push({ kind: 'not-provided', service: name })
      for (const [name, value] of provided) services.set(name, value)
      registrations.push({
        slots,
        commands,
        functions,
        slices,
        views,
        settings,
        motions,
        plugins: { [id]: meta.version },
      })
      return { ok: true, schemas, issues }
    },
    runtime() {
      if (runtime) return runtime
      const commands: Record<string, CommandDefinition> = {}
      const functions: Record<string, FunctionDefinition> = {}
      const slices: Record<string, { initial: JsonValue; owner: string }> = {}
      const plugins: Record<string, string> = {}
      const views: Record<string, ViewDefinition> = {}
      const slots: Record<string, { component: unknown; owner: string }> = {}
      const settings: Record<string, SettingDefinition & { owner: string }> = {}
      const motions: Record<string, Motion & { owner: string }> = {}
      const names = new Map<string, FunctionDefinition[]>()
      const motionNames = new Map<string, (Motion & { owner: string })[]>()
      for (const registration of registrations) {
        for (const [key, value] of Object.entries(registration.slots))
          defineEntry(slots, key, value)
        for (const [key, value] of Object.entries(registration.views))
          defineEntry(views, key, value)
        for (const [key, value] of Object.entries(registration.settings))
          defineEntry(settings, key, value)
        for (const [key, value] of Object.entries(registration.motions)) {
          defineEntry(motions, key, value)
          const name = key.slice(value.owner.length + 1)
          motionNames.set(name, [...(motionNames.get(name) ?? []), value])
        }
        for (const [key, value] of Object.entries(registration.commands))
          defineEntry(commands, key, value)
        for (const [key, value] of Object.entries(registration.slices))
          defineEntry(slices, key, value)
        for (const [key, value] of Object.entries(registration.plugins))
          defineEntry(plugins, key, value)
        for (const [key, value] of Object.entries(registration.functions))
          names.set(key, [...(names.get(key) ?? []), value])
      }
      for (const [name, entries] of names)
        if (entries.length === 1) defineEntry(functions, name, entries[0] as FunctionDefinition)
      // Motion IR retains authored names, including unqualified names (as in the schema registry).
      for (const [name, entries] of motionNames)
        if (entries.length === 1 && entries[0]) defineEntry(motions, name, entries[0])
      runtime = Object.freeze({
        slots: Object.freeze(slots),
        views: Object.freeze(views),
        settings: Object.freeze(settings),
        motions: Object.freeze(motions),
        commands: Object.freeze(commands),
        functions: Object.freeze(functions),
        slices: Object.freeze(slices),
        plugins: Object.freeze(plugins),
      })
      return runtime
    },
  }
}
