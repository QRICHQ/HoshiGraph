import { expect, it, vi } from 'vitest'
import { isJsonValue, jsonErrorPath } from '../index'

it('shares traversal between the JSON predicate and pointer check, accepting shared references and rejecting cycles', () => {
  const shared = { value: [null, true, 1, '中文'] }
  expect(jsonErrorPath([shared, shared])).toBeNull()
  expect(isJsonValue([shared, shared])).toBe(true)
  const cycle: Record<string, unknown> = {}
  cycle.self = cycle
  expect(jsonErrorPath(cycle)).toBe('/self')
  expect(isJsonValue(cycle)).toBe(false)
})
it.each([
  [undefined, ''],
  [NaN, ''],
  [{ 'a/b~': [Infinity] }, '/a~1b~0/0'],
  [{ nested: new Date(0) }, '/nested'],
  [{ nested: () => 1 }, '/nested'],
  [Array(1), ''],
  [Object.assign([1], { extra: 2 }), ''],
  [Object.defineProperty({}, 'hidden', { value: 1 }), '/hidden'],
  [{ [Symbol('key')]: 1 }, ''],
])(
  'returns consistent validation results and the first pointer for invalid JSON case %#',
  (value, path) => {
    expect(jsonErrorPath(value)).toBe(path)
    expect(isJsonValue(value)).toBe(false)
  },
)
it('rejects JSON without invoking accessors or toJSON and treats proxy inspection errors as invalid JSON', () => {
  const getter = vi.fn(() => 1),
    hook = vi.fn(() => ({}))
  const value = { nested: Object.defineProperty({}, 'x', { get: getter, enumerable: true }) }
  expect(jsonErrorPath(value)).toBe('/nested/x')
  expect(jsonErrorPath({ toJSON: hook })).toBe('/toJSON')
  expect(getter).not.toHaveBeenCalled()
  expect(hook).not.toHaveBeenCalled()
  const proxy = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error('trap')
      },
    },
  )
  expect(jsonErrorPath({ nested: proxy })).toBe('/nested')
  expect(isJsonValue(proxy)).toBe(false)
})
