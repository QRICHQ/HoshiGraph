import type { IRExpr, JsonValue } from '@hoshigraph/script'
import { expect, it, vi } from 'vitest'
import { RuntimeError } from '../diagnostics'
import { assignPath, resolveTarget } from './assign'
import { binary, type EvalEnv, evaluate } from './evaluate'
import { SeededRandom } from './random'

function env(): EvalEnv {
  return {
    read: () => null,
    fn: () => undefined,
    allow: 'random',
    seed: 0,
    random: new SeededRandom({ seed: 0, counter: 0 }),
  }
}
it('对象新键及数字键写入，数组只能修改已有元素，保持结构共享', () => {
  const sibling = { keep: [1] }
  const root = { list: [1, 2], sibling }
  const value = assignPath(root, ['list', 1], 3) as typeof root
  expect(value).toEqual({ list: [1, 3], sibling })
  expect(value).not.toBe(root)
  expect(value.list).not.toBe(root.list)
  expect(value.sibling).toBe(sibling)
  expect(root.list).toEqual([1, 2])
  expect(assignPath({}, [2], true)).toEqual({ '2': true })
  expect(assignPath({}, [-0], true)).toEqual({ '0': true })
  expect(assignPath({}, [1.5], true)).toEqual({ '1.5': true })
  expect(assignPath(root, ['new'], null)).toEqual({ ...root, new: null })
  expect(assignPath(root, [], sibling)).toBe(sibling)
})
it.each<[JsonValue, (string | number)[], string]>([
  [[1], [1], 'HS6017'],
  [[1], [5], 'HS6017'],
  [[1], [-1], 'HS6007'],
  [[1], [0.5], 'HS6007'],
  [[1], ['0'], 'HS6007'],
  [{ a: null }, ['a', 'x'], 'HS6005'],
  [{}, ['a', 'x'], 'HS6005'],
  [{ a: 'text' }, ['a', 0], 'HS6005'],
  [null, ['x'], 'HS6005'],
])('写入 %j 的路径 %j 失败时不修改输入', (root, path, expected) => {
  const before = JSON.stringify(root)
  expect(() => assignPath(root, path, 7)).toThrow(expect.objectContaining({ code: expected }))
  expect(JSON.stringify(root)).toBe(before)
})
it.each(['__proto__', 'constructor', 'hasOwnProperty'])(
  '特殊键 %s 可以创建并沿已有路径写入',
  (key) => {
    const root = assignPath({}, [key], { x: 1 })
    const changed = assignPath(root, [key, 'x'], 2)
    expect(Object.getPrototypeOf(changed)).toBe(null)
    expect(evaluate({ member: { lit: changed }, name: key }, env())).toEqual({ x: 2 })
    expect(evaluate({ member: { lit: root }, name: key }, env())).toEqual({ x: 1 })
    expect(() => assignPath({}, [key, 'x'], 2)).toThrow(RuntimeError)
  },
)
it.each(['local', 'data'] as const)('赋值目标不能以 %s 为根', (scope) => {
  expect(() => resolveTarget({ index: { var: 'x', scope }, at: { lit: 0 } }, env())).toThrow(
    expect.objectContaining({ code: 'HS6016' }),
  )
})
it('目标只计算下标，支持两种可写作用域并拒绝其他根与键类型', () => {
  const e = env()
  e.read = vi.fn(() => null)
  expect(resolveTarget({ index: { var: 'x', scope: 'state' }, at: { lit: 2 } }, e)).toEqual({
    scope: 'state',
    name: 'x',
    path: [2],
  })
  expect(
    resolveTarget({ member: { var: 'x', scope: 'persistent' }, name: '__proto__' }, e),
  ).toEqual({ scope: 'persistent', name: 'x', path: ['__proto__'] })
  expect(e.read).not.toHaveBeenCalled()
  expect(() => resolveTarget({ lit: 0 }, e)).toThrow(RuntimeError)
  for (const lit of [true, null, [], {}])
    expect(() => resolveTarget({ index: { var: 'x', scope: 'state' }, at: { lit } }, e)).toThrow(
      expect.objectContaining({ code: 'HS6006' }),
    )
})
it('所有下标先于右侧且从左到右求值，复合赋值只读取根一次', () => {
  const e = env()
  const reference = new SeededRandom({ seed: 0, counter: 0 })
  const expected = [reference.next(), reference.next(), reference.next()]
  const random: IRExpr = { call: 'random', args: [] }
  const target: IRExpr = { index: { index: { var: 'x', scope: 'state' }, at: random }, at: random }
  const resolved = resolveTarget(target, e)
  expect(resolved.path).toEqual(expected.slice(0, 2))
  expect(e.random?.state.counter).toBe(2)
  expect(evaluate(random, e)).toBe(expected[2])
  expect(e.random?.state.counter).toBe(3)
  e.read = vi.fn(() => ({ a: 5 }))
  const simple = resolveTarget({ member: { var: 'x', scope: 'state' }, name: 'a' }, e)
  const root = e.read(simple.scope, simple.name)
  const previous = evaluate({ member: { lit: root }, name: 'a' }, e)
  expect(assignPath(root, simple.path, binary('+', previous, 2))).toEqual({ a: 7 })
  expect(e.read).toHaveBeenCalledTimes(1)
})
