import type { ArgSchema, CommandSchema } from '@hoshigraph/script'

/** Define an own property so names like __proto__ cannot change the object's prototype. */
export function defineEntry<T>(target: Record<string, T>, name: string, value: T): void {
  Object.defineProperty(target, name, { value, enumerable: true })
}

export function pick<T, K extends keyof T>(value: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(
    keys
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, Array.isArray(value[key]) ? [...value[key]] : value[key]]),
  ) as Pick<T, K>
}
export function arg(value: ArgSchema): ArgSchema {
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
export function command(value: CommandSchema): CommandSchema {
  return {
    ...pick(value, [
      'flow',
      'modifiers',
      'body',
      'parent',
      'waits',
      'foreground',
      'yieldable',
      'inline',
    ]),
    ...(value.ai === undefined ? {} : { ai: pick(value.ai, ['description', 'pitfalls']) }),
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
