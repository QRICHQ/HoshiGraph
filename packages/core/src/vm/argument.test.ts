import type { ArgSchema, JsonValue } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { normalizeArgument } from './argument'

it.each(['string', 'item', 'color', 'asset', 'play', 'screen', 'label'] as const)(
  'requires a string for %s',
  (type) => {
    expect(normalizeArgument('arg', { type }, 'id')).toBe('id')
    expect(() => normalizeArgument('arg', { type }, 1)).toThrow(
      `Argument arg expects ${type}, received number`,
    )
  },
)

it.each(['motion', 'transition', 'shape'] as const)('normalizes %s calls', (type) => {
  const call = { call: 'fade', args: [12] }
  expect(normalizeArgument('arg', { type }, 'fade')).toEqual({ call: 'fade', args: [] })
  expect(normalizeArgument('arg', { type }, call)).toEqual(call)
  for (const invalid of [{ call: 1, args: [] }, { call: 'fade', args: null }, []])
    expect(() => normalizeArgument('arg', { type }, invalid)).toThrow(
      expect.objectContaining({ code: 'HS6053' }),
    )
})

const accepted: [ArgSchema, JsonValue, JsonValue][] = [
  [{ type: 'text' }, { b: 2, a: 1 }, [{ text: '{"a":1,"b":2}' }]],
  [{ type: 'enum', values: ['on'] }, 'on', 'on'],
  [{ type: 'number' }, 0.5, 0.5],
  [{ type: 'duration' }, 0.1236, 124],
  [{ type: 'bool' }, false, false],
  [{ type: 'character' }, 'hina.a.b', { name: 'hina', attrs: ['a', 'b'] }],
  [{ type: 'character' }, { name: 'hina', attrs: [] }, { name: 'hina', attrs: [] }],
  [{ type: 'attrs' }, ['smile'], ['smile']],
  [{ type: 'list', of: { type: 'list', of: { type: 'duration' } } }, [[0.5]], [[500]]],
  [{ type: 'list' }, [1, null], [1, null]],
  [{ type: 'expr' }, null, null],
  [{ type: 'any' }, [true], [true]],
]
it.each(accepted)('normalizes %j from %j', (schema, input, result) => {
  expect(normalizeArgument('arg', schema, input)).toEqual(result)
})

const rejected: [ArgSchema, JsonValue, string][] = [
  [{ type: 'enum', values: ['on'] }, 'off', 'string'],
  [{ type: 'enum', values: ['on'] }, 1, 'number'],
  [{ type: 'number' }, Infinity, 'number'],
  [{ type: 'number' }, '1', 'string'],
  [{ type: 'duration' }, Number.MAX_VALUE, 'number'],
  [{ type: 'duration' }, '1', 'string'],
  [{ type: 'bool' }, null, 'null'],
  [{ type: 'character' }, '', 'string'],
  [{ type: 'character' }, '.smile', 'string'],
  [{ type: 'character' }, { name: 1, attrs: [] }, 'object'],
  [{ type: 'character' }, { name: 'hina', attrs: [1] }, 'object'],
  [{ type: 'attrs' }, ['smile', 2], 'array'],
  [{ type: 'list' }, {}, 'object'],
]
it.each(rejected)('rejects %j from %j', (schema, input, actual) => {
  expect(() => normalizeArgument('arg', schema, input)).toThrow(
    expect.objectContaining({
      code: 'HS6053',
      message: `Argument arg expects ${schema.type}, received ${actual}`,
    }),
  )
})
