import { type JsonValue, isJsonValue as scriptIsJsonValue } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { isJsonValue as publicCoreIsJsonValue } from '../index'
import { equal, isJsonValue, toText, truthy } from './values'

it.each<[JsonValue, string]>([
  [12, '12'],
  [0.1 + 0.2, '0.30000000000000004'],
  [-0, '0'],
  [true, 'true'],
  [false, 'false'],
  [null, 'null'],
  ['中文', '中文'],
  [{ z: [null, { b: 2, a: 1 }], a: false }, '{"a":false,"z":[null,{"a":1,"b":2}]}'],
  [{ '10': 1, '2': 2, '1': 3 }, '{"1":3,"10":1,"2":2}'],
])('统一转为文字：%j', (value, expected) => {
  expect(toText(value)).toBe(expected)
})
it('共享引用不是循环，空容器是真值，相等忽略对象键序', () => {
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
it('JSON 检查不执行访问器并拒绝隐藏数据、符号键和数组附加字段', () => {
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

it('script 和 core 的公共 JSON 校验导出是同一个函数', () => {
  expect(publicCoreIsJsonValue).toBe(scriptIsJsonValue)
  expect(isJsonValue).toBe(scriptIsJsonValue)
})
