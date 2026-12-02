import type { IRExpr, JsonValue } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { RuntimeError } from '../diagnostics'
import { type EvalEnv, evaluate } from './evaluate'
import { SeededRandom } from './random'
import { isJsonValue } from './values'

it('evaluates seeded random expression trees to JSON or HS6 errors with deterministic results and draw counts', () => {
  const source = new SeededRandom({ seed: 20261027, counter: 0 })
  const values: JsonValue[] = [
    null,
    true,
    false,
    0,
    -0,
    1,
    -2.5,
    Number.MAX_VALUE,
    '',
    '中文😀',
    [],
    [1, { x: 2 }],
    { '1': [3], x: null },
    JSON.parse('{"__proto__":4}'),
  ]
  const operators = [
    '??',
    '||',
    '&&',
    '==',
    '!=',
    '<',
    '<=',
    '>',
    '>=',
    'in',
    '+',
    '-',
    '*',
    '/',
    '%',
  ]
  function tree(depth: number): IRExpr {
    if (!depth) return { lit: values[source.int(0, values.length - 1)] as JsonValue }
    switch (source.int(0, 9)) {
      case 0:
        return { lit: values[source.int(0, values.length - 1)] as JsonValue }
      case 1:
        return {
          binary: operators[source.int(0, operators.length - 1)] as string,
          left: tree(depth - 1),
          right: tree(depth - 1),
        }
      case 2:
        return { unary: source.int(0, 1) ? '!' : '-', arg: tree(depth - 1) }
      case 3:
        // biome-ignore lint/suspicious/noThenProperty: IR contract.
        return { cond: tree(depth - 1), then: tree(depth - 1), else: tree(depth - 1) }
      case 4:
        return { array: [tree(depth - 1), tree(depth - 1)] }
      case 5:
        return {
          object: [
            ['__proto__', tree(depth - 1)],
            ['x', tree(depth - 1)],
          ],
        }
      case 6:
        return { index: tree(depth - 1), at: tree(depth - 1) }
      case 7:
        return { member: tree(depth - 1), name: '__proto__' }
      case 8:
        return { call: 'random', args: [] }
      default:
        return { call: ['len', 'min', 'pick'][source.int(0, 2)] as string, args: [tree(depth - 1)] }
    }
  }
  function run(expr: IRExpr): unknown {
    const env: EvalEnv = {
      read: () => null,
      fn: () => undefined,
      allow: 'random',
      seed: 42,
      random: new SeededRandom({ seed: 42, counter: 7 }),
    }
    try {
      const result = evaluate(expr, env)
      expect(isJsonValue(result)).toBe(true)
      return { result, state: env.random?.state }
    } catch (error) {
      expect(error).toBeInstanceOf(RuntimeError)
      const runtime = error as RuntimeError
      expect(runtime.code).toMatch(/^HS6\d{3}$/)
      return { code: runtime.code, params: runtime.params, state: env.random?.state }
    }
  }
  for (let i = 0; i < 1500; i++) {
    const expr = tree(4)
    expect(run(expr)).toEqual(run(expr))
  }
})
