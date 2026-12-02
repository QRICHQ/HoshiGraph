import { type JsonValue, isJsonValue as scriptIsJsonValue } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { isJsonValue as publicCoreIsJsonValue } from '../index'
import { equal, isJsonValue, toText, truthy } from './values'

it.each<[string, JsonValue, string]>([
  ['an integer', 12, '12'],
  ['a floating-point sum', 0.1 + 0.2, '0.30000000000000004'],
  ['negative zero', -0, '0'],
  ['true', true, 'true'],
  ['false', false, 'false'],
  ['null', null, 'null'],
  ['a Unicode string', '中文', '中文'],
  [
    'a nested object',
    { z: [null, { b: 2, a: 1 }], a: false },
    '{"a":false,"z":[null,{"a":1,"b":2}]}',
  ],
  ['numeric object keys', { '10': 1, '2': 2, '1': 3 }, '{"1":3,"10":1,"2":2}'],
])('converts %s to text consistently', (_name, value, expected) => {
  expect(toText(value)).toBe(expected)
})
it('accepts shared references, treats empty containers as truthy and ignores object key order in equality', () => {
  const shared = { x: 1 }
  expect(isJsonValue([shared, shared])).toBe(true)
  expect(isJsonValue(Object.assign(Object.create(null), { x: [1] }))).toBe(true)
  expect(truthy([])).toBe(true)
  expect(truthy({})).toBe(true)
  expect(equal({ x: 1 }, { y: 1 })).toBe(false)
  expect(equal([1], [1, 2])).toBe(false)
  expect(equal(null, {})).toBe(false)
  expect(equal({ z: [], a: {} }, { a: {}, z: [] })).toBe(true)
})
it('validates JSON without invoking accessors and rejects hidden data, symbol keys and extra array fields', () => {
  let reads = 0
  expect(
    isJsonValue({
      get x() {
        reads++
        return 1
      },
    }),
  ).toBe(false)
  expect(reads).toBe(0)
  expect(isJsonValue({ [Symbol('x')]: 1 })).toBe(false)
  expect(isJsonValue(Object.defineProperty({}, 'x', { value: 1 }))).toBe(false)
  expect(isJsonValue(Object.assign([1], { extra: 2 }))).toBe(false)
  expect(
    isJsonValue(
      new Proxy(
        {},
        {
          ownKeys() {
            throw new Error('trap')
          },
        },
      ),
    ),
  ).toBe(false)
})

it('exports the same JSON validator from script and core', () => {
  expect(publicCoreIsJsonValue).toBe(scriptIsJsonValue)
  expect(isJsonValue).toBe(scriptIsJsonValue)
})
