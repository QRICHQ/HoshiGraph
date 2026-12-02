import type { IRExpr, JsonValue } from '@hoshigraph/script'
import { expect, it, vi } from 'vitest'
import { RuntimeError } from '../diagnostics'
import { binary, type EvalEnv, evaluate, evaluateCallStatement } from './evaluate'
import { SeededRandom } from './random'

const lit = (value: JsonValue): IRExpr => ({ lit: value })
const call = (name: string, ...args: JsonValue[]): IRExpr => ({ call: name, args: args.map(lit) })
function env(): EvalEnv {
  return {
    read: () => null,
    fn: () => undefined,
    allow: 'random',
    seed: 1234567,
    random: new SeededRandom({ seed: 1234567, counter: 0 }),
  }
}
function code(action: () => unknown, expected: string): void {
  expect(action).toThrow(RuntimeError)
  try {
    action()
  } catch (error) {
    expect(error).toMatchObject({ code: expected })
  }
}
it.each<[string, JsonValue, JsonValue, JsonValue]>([
  ['??', null, 8, 8],
  ['??', false, 8, false],
  ['||', 0, 8, 8],
  ['||', [], 8, []],
  ['&&', '', 8, ''],
  ['&&', {}, 8, 8],
  ['==', { b: [1, { x: null }], a: true }, { a: true, b: [1, { x: null }] }, true],
  ['==', [1], [2], false],
  ['==', {}, [], false],
  ['==', 1, '1', false],
  ['==', -0, 0, true],
  ['!=', [1], [2], true],
  ['!=', { x: 1 }, { x: 1 }, false],
  ['<', 1, 2, true],
  ['<=', 1, 1, true],
  ['>', 'b', 'a', true],
  ['>=', 'a', 'a', true],
  ['<', '😀', '\ue000', true],
  ['>', 1, 2, false],
  ['>=', 1, 2, false],
  ['<=', 'b', 'a', false],
  ['+', 1, 2, 3],
  ['+', 'x', { z: 1, a: [true] }, 'x{"a":[true],"z":1}'],
  ['+', null, 'x', 'nullx'],
  ['+', [1], [2, 3], [1, 2, 3]],
  ['-', 3, 5, -2],
  ['*', 3, -2, -6],
  ['/', 7, 2, 3.5],
  ['%', -7, 3, -1],
  ['%', 7, -3, 1],
  ['in', { a: [1] }, [{ a: [1] }], true],
  ['in', null, [null], true],
  ['in', 3, [1], false],
  ['in', 'x', { x: null }, true],
  ['in', 'missing', {}, false],
  ['in', 1, { '1': true }, true],
  ['in', -0, { '0': true }, true],
  ['in', 1.5, { '1.5': true }, true],
  ['in', '中', '中文', true],
  ['in', 'a', '中文', false],
])('evaluates binary operator %s for operand pair %#', (operator, left, right, expected) => {
  expect(evaluate({ binary: operator, left: lit(left), right: lit(right) }, env())).toEqual(
    expected,
  )
})
it.each<[string, JsonValue, JsonValue, string]>([
  ...['<', '<=', '>', '>='].flatMap(
    (op) =>
      [
        [op, 1, '1', 'HS6002'],
        [op, null, null, 'HS6002'],
      ] as [string, JsonValue, JsonValue, string][],
  ),
  ...['+', '-', '*', '/', '%'].map(
    (op) => [op, {}, 2, 'HS6002'] as [string, JsonValue, JsonValue, string],
  ),
  ['+', [], {}, 'HS6002'],
  ['+', true, 1, 'HS6002'],
  ['/', 1, 0, 'HS6004'],
  ['%', 1, -0, 'HS6004'],
  ['+', Number.MAX_VALUE, Number.MAX_VALUE, 'HS6003'],
  ['-', -Number.MAX_VALUE, Number.MAX_VALUE, 'HS6003'],
  ['*', Number.MAX_VALUE, 2, 'HS6003'],
  ['/', 1, Number.MIN_VALUE, 'HS6003'],
  ['in', 1, '123', 'HS6002'],
  ['in', 'x', null, 'HS6002'],
  ['in', 'x', 1, 'HS6002'],
  ...[true, null, [], {}].map(
    (key) => ['in', key, {}, 'HS6006'] as [string, JsonValue, JsonValue, string],
  ),
  ['**', 2, 3, 'HS6001'],
])(
  'rejects invalid operands for binary operator %s given %j and %j',
  (operator, left, right, expected) => {
    code(() => evaluate({ binary: operator, left: lit(left), right: lit(right) }, env()), expected)
  },
)
it.each<JsonValue>([false, null, 0, -0, '', true, 1, -1, [], {}])(
  'negates the truthiness of %s',
  (value) => {
    expect(evaluate({ unary: '!', arg: lit(value) }, env())).toBe(!value)
  },
)
it('accepts only numbers for unary minus and reports an internal diagnostic for an unknown unary operator', () => {
  expect(evaluate({ unary: '-', arg: lit(2) }, env())).toBe(-2)
  code(() => evaluate({ unary: '-', arg: lit('2') }, env()), 'HS6002')
  code(() => evaluate({ unary: '~', arg: lit(2) } as unknown as IRExpr, env()), 'HS6001')
})
it.each<[string, JsonValue]>([
  ['&&', false],
  ['||', true],
  ['??', 0],
])(
  'short-circuits %s without calling a function or advancing the random stream',
  (operator, left) => {
    const e = env()
    const fn = vi.fn(() => 1)
    e.fn = () => ({ effect: 'read', minArgs: 0, call: fn })
    for (const right of [call('probe'), call('random')])
      expect(evaluate({ binary: operator, left: lit(left), right }, e)).toBe(left)
    expect(fn).not.toHaveBeenCalled()
    expect(e.random?.state.counter).toBe(0)
  },
)
it('evaluates only the selected ternary branch and evaluates container elements and call arguments left to right', () => {
  const e = env()
  const order: number[] = []
  e.fn = (name) => ({
    effect: 'read',
    minArgs: 0,
    call: (args) => {
      if (name !== 'record') return [...args]
      order.push(args[0] as number)
      return args[0]
    },
  })
  const record = (n: number) => call('record', n)
  // biome-ignore lint/suspicious/noThenProperty: IR contract.
  expect(evaluate({ cond: lit(false), then: call('random'), else: lit(4) }, e)).toBe(4)
  // biome-ignore lint/suspicious/noThenProperty: IR contract.
  expect(evaluate({ cond: lit(true), then: lit(3), else: call('random') }, e)).toBe(3)
  evaluate(
    {
      call: 'collect',
      args: [
        { array: [record(1), record(2)] },
        {
          object: [
            ['b', record(3)],
            ['a', record(4)],
          ],
        },
      ],
    },
    e,
  )
  expect(order).toEqual([1, 2, 3, 4])
  expect(e.random?.state.counter).toBe(0)
})
it.each<[JsonValue, JsonValue, JsonValue]>([
  [{ '1': ['visitor'] }, 1, ['visitor']],
  [{ '1.5': 3 }, 1.5, 3],
  [{ '0': 7 }, -0, 7],
  [{}, 'absent', null],
  [[1], 0, 1],
  [[1], 1, null],
  [[1], 1e30, null],
])('reads from %j using subscript %j', (container, key, expected) => {
  expect(evaluate({ index: lit(container), at: lit(key) }, env())).toEqual(expected)
})
it.each<[JsonValue, JsonValue, string]>([
  [[1], -1, 'HS6007'],
  [[1], 0.5, 'HS6007'],
  [[1], '0', 'HS6007'],
  [null, 'x', 'HS6005'],
  ['abc', 0, 'HS6005'],
  [false, 'x', 'HS6005'],
  [1, 'x', 'HS6005'],
  ...[null, true, [], {}].map((key) => [{}, key, 'HS6006'] as [JsonValue, JsonValue, string]),
])('rejects subscripting %j with %j', (container, key, expected) => {
  code(() => evaluate({ index: lit(container), at: lit(key) }, env()), expected)
})
it.each(['__proto__', 'constructor', 'hasOwnProperty'])(
  'treats the special key %s as data in literals, lookups, membership and equality',
  (key) => {
    const value = evaluate({ object: [[key, lit({ x: 2 })]] }, env())
    expect(Object.getPrototypeOf(value)).toBe(null)
    expect(evaluate({ member: lit(value), name: key }, env())).toEqual({ x: 2 })
    expect(evaluate({ index: lit(value), at: lit(key) }, env())).toEqual({ x: 2 })
    expect(binary('in', key, value)).toBe(true)
    expect(binary('==', value, JSON.parse(`{"${key}":{"x":2}}`))).toBe(true)
    expect(binary('in', key, {})).toBe(false)
    expect(evaluate({ member: lit({}), name: key }, env())).toBe(null)
  },
)
it.each<[string, JsonValue[], JsonValue]>([
  ['len', ['中文😀'], 3],
  ['len', [[1, 2]], 2],
  ['len', [{ x: 1 }], 1],
  ['min', [4, -2, 3], -2],
  ['max', [4, -2, 3], 4],
  ['min', [[4, -2]], -2],
  ['max', [[4, -2]], 4],
  ['min', [2], 2],
  ['floor', [-2.3], -3],
  ['ceil', [-2.3], -2],
  ['round', [-2.5], -3],
  ['round', [2.5], 3],
  ['clamp', [7, 1, 4], 4],
  ['clamp', [-1, 1, 4], 1],
  ['clamp', [2, 1, 4], 2],
  ['includes', [[{ x: 1 }], { x: 1 }], true],
  ['includes', [{ '1': null }, 1], true],
  ['includes', ['中文', '文'], true],
  ['randint', [5, 5], 5],
  ['pick', [[7]], 7],
])('evaluates the built-in function %s for argument list %#', (name, args, expected) => {
  expect(evaluate(call(name, ...args), env())).toEqual(expected)
})
it('uses the same cursor for random and returns a number in the half-open interval', () => {
  const e = env()
  const result = evaluate(call('random'), e) as number
  expect(result).toBeGreaterThanOrEqual(0)
  expect(result).toBeLessThan(1)
  expect(e.random?.state.counter).toBe(1)
})
it.each<[string, JsonValue[], string]>([
  ['len', [null], 'HS6002'],
  ['len', [1], 'HS6002'],
  ['min', [[]], 'HS6013'],
  ['max', [[]], 'HS6013'],
  ['min', [[1, '2']], 'HS6002'],
  ['max', [1, []], 'HS6002'],
  ...['floor', 'ceil', 'round'].map(
    (name) => [name, ['2'], 'HS6002'] as [string, JsonValue[], string],
  ),
  ['clamp', [0, 3, 1], 'HS6014'],
  ['clamp', ['0', 1, 2], 'HS6002'],
  ['randint', [1.5, 3], 'HS6014'],
  ['randint', [3, 1], 'HS6014'],
  ['randint', [0, 2 ** 53], 'HS6014'],
  ['pick', [[]], 'HS6013'],
  ['pick', ['abc'], 'HS6002'],
  ['includes', ['123', 1], 'HS6002'],
  ['len', [], 'HS6009'],
  ['len', [1, 2], 'HS6009'],
  ['min', [], 'HS6009'],
  ['random', [1], 'HS6009'],
])('rejects invalid arguments to the built-in function %s given %j', (name, args, expected) => {
  code(() => evaluate(call(name, ...args), env()), expected)
})
it('checks function existence, arity and effect before evaluation and permits write calls only at the statement root', () => {
  const e = env()
  const fn = vi.fn(() => null)
  e.fn = (name) =>
    name === 'write' ? { effect: 'write', minArgs: 1, maxArgs: 1, call: fn } : undefined
  code(() => evaluate(call('missing'), e), 'HS6008')
  code(() => evaluate(call('write', 1), e), 'HS6010')
  evaluateCallStatement(call('write', 1), { ...e, allow: 'read' })
  expect(fn).toHaveBeenCalledTimes(1)
  code(() => evaluateCallStatement({ call: 'write', args: [call('write', 1)] }, e), 'HS6010')
  code(() => evaluateCallStatement(call('write'), e), 'HS6009')
  code(() => evaluateCallStatement(lit(1), e), 'HS6001')
  for (const name of ['random', 'randint', 'pick']) {
    const args = name === 'random' ? [] : name === 'randint' ? [1, 2] : [[1]]
    code(() => evaluate(call(name, ...args), { ...e, allow: 'read' }), 'HS6010')
    code(() => evaluate(call(name, ...args), { ...e, random: undefined }), 'HS6011')
  }
  code(
    () => evaluateCallStatement({ call: 'write', args: [call('random')] }, { ...e, allow: 'read' }),
    'HS6010',
  )
  evaluateCallStatement({ call: 'write', args: [call('random')] }, e)
  expect(e.random?.state.counter).toBe(1)
})
it('requires a capability and a random cursor for registered random functions', () => {
  const e = env()
  e.fn = () => ({ effect: 'random', minArgs: 0, call: () => e.random?.next() })
  code(() => evaluate(call('custom'), { ...e, allow: 'read' }), 'HS6010')
  code(() => evaluate(call('custom'), { ...e, random: undefined }), 'HS6011')
  evaluate(call('custom'), e)
  expect(e.random?.state.counter).toBe(1)
})
class Instance {
  x = 1
}
const cycle: unknown[] = []
cycle.push(cycle)
it.each([undefined, NaN, Infinity, new Date(0), new Instance(), cycle, Array(2), 1n, () => 1])(
  'rejects non-JSON result %s from a registered function in case %#',
  (result) => {
    const e = env()
    e.fn = () => ({ effect: 'read', minArgs: 0, call: () => result })
    expect(() => evaluate(call('broken'), e)).toThrow(
      expect.objectContaining({ code: 'HS6012', params: { name: 'broken' } }),
    )
    expect(() => evaluateCallStatement(call('broken'), e)).toThrow(RuntimeError)
  },
)
it('propagates host read and callback errors unchanged and gives built-ins precedence over registered functions', () => {
  const e = env()
  const error = new Error('host failure')
  e.read = vi.fn(() => {
    throw error
  })
  expect(() => evaluate({ var: 'missing', scope: 'local' }, e)).toThrow(error)
  expect(e.read).toHaveBeenCalledWith('local', 'missing')
  e.fn = () => ({
    effect: 'read',
    minArgs: 0,
    call: () => {
      throw error
    },
  })
  expect(() => evaluate(call('host'), e)).toThrow(error)
  expect(evaluate(call('len', [1]), e)).toBe(1)
})

it('reads numeric data keys in visitors.nights[night] using the scope of night', () => {
  const e = env()
  const read = vi.fn((scope: string, name: string): JsonValue => {
    if (scope === 'data' && name === 'visitors') return { nights: { '1': ['first visitor'] } }
    return 1
  })
  e.read = read
  expect(
    evaluate(
      {
        index: { member: { var: 'visitors', scope: 'data' }, name: 'nights' },
        at: { var: 'night', scope: 'state' },
      },
      e,
    ),
  ).toEqual(['first visitor'])
  expect(read.mock.calls).toEqual([
    ['data', 'visitors'],
    ['state', 'night'],
  ])
})
it('accepts all JSON types and shared plain objects as registered function results', () => {
  const e = env()
  const shared = { a: 1 }
  for (const result of [
    null,
    false,
    0,
    'text',
    [],
    { x: 1 },
    [shared, shared],
    Object.assign(Object.create(null), { __proto__: null }),
  ]) {
    e.fn = () => ({ effect: 'read', minArgs: 0, call: () => result })
    expect(evaluate(call('valid'), e)).toBe(result)
  }
})
it('skips random argument evaluation when call validation fails', () => {
  const e = env()
  const random = call('random')
  for (const expr of [
    { call: 'missing', args: [random] },
    { call: 'len', args: [random, random] },
  ])
    expect(() => evaluate(expr, e)).toThrow(RuntimeError)
  expect(e.random?.state.counter).toBe(0)
})

it('evaluates half-open ranges and enforces the output cap before allocation', () => {
  const read = { ...env(), allow: 'read' as const, random: undefined, seed: 7 }
  expect(evaluate(call('seed'), read)).toBe(7)
  expect(evaluate(call('range', -2, 2), read)).toEqual([-2, -1, 0, 1])
  expect(evaluate(call('range', -2), read)).toEqual([])
  expect(evaluate(call('range', 3, 3), read)).toEqual([])
  expect(evaluate(call('range', 10000), read)).toHaveLength(10000)
  for (const arg of [0.5, 10001]) code(() => evaluate(call('range', arg), read), 'HS6014')
  code(() => evaluate(call('range', 0, null), read), 'HS6002')
  code(() => evaluate(call('seed', 1), read), 'HS6009')
})

it('delegates collection builtins to the main cursor and blocks them in read contexts', () => {
  const e = env()
  const list = [1, 2, 3]
  for (const [name, args, expected] of [
    ['shuffle', [list], [3, 2, 1]],
    ['sample', [list, 2], [1, 3]],
    ['weighted', [list, [0, 1, 0]], 2],
  ] as [string, JsonValue[], JsonValue][]) {
    expect(evaluate(call(name, ...args), e)).toEqual(expected)
    code(() => evaluate(call(name, ...args), { ...e, allow: 'read' }), 'HS6010')
  }
  expect(e.random?.state).toEqual({ seed: 1234567, counter: 5 })
})
