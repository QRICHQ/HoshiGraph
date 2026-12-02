import type { ArgSchema, JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import { toText } from '../expr/values'

function strings(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/** Convert an evaluated expression to the same representation as a bound literal. */
export function normalizeArgument(name: string, schema: ArgSchema, value: JsonValue): JsonValue {
  switch (schema.type) {
    case 'text':
      return [{ text: toText(value) }]
    case 'string':
    case 'item':
    case 'color':
    case 'asset':
    case 'play':
    case 'screen':
    case 'label':
      if (typeof value === 'string') return value
      break
    case 'enum':
      if (typeof value === 'string' && schema.values?.includes(value)) return value
      break
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value)) return value
      break
    case 'duration':
      if (typeof value === 'number' && Number.isFinite(value * 1000))
        return Math.round(value * 1000)
      break
    case 'bool':
      if (typeof value === 'boolean') return value
      break
    case 'character':
      if (typeof value === 'string') {
        const [name = '', ...attrs] = value.split('.')
        if (name) return { name, attrs }
        break
      }
      if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof value.name === 'string' &&
        strings(value.attrs)
      )
        return value
      break
    case 'attrs':
      if (strings(value)) return value
      break
    case 'motion':
    case 'transition':
    case 'shape':
      if (typeof value === 'string') return { call: value, args: [] }
      if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof value.call === 'string' &&
        Array.isArray(value.args)
      )
        return value
      break
    case 'list': {
      const element = schema.of
      if (Array.isArray(value))
        return element
          ? value.map((item, index) => normalizeArgument(`${name}[${index}]`, element, item))
          : value
      break
    }
    case 'expr':
    case 'any':
      return value
  }
  throw new RuntimeError('HS6053', {
    name,
    expected: schema.type,
    actual: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
  })
}
