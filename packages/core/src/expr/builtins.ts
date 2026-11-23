import type { JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import type { EvalEnv, EvalFunction } from './evaluate'
import type { SeededRandom } from './random'
import { includes, number } from './values'

export function builtin(name: string, env: EvalEnv): EvalFunction | undefined {
  const read = (
    minArgs: number,
    maxArgs: number | undefined,
    call: EvalFunction['call'],
  ): EvalFunction => ({ effect: 'read', minArgs, maxArgs, call })
  const numeric = (operation: (value: number) => number): EvalFunction =>
    read(1, 1, (args) => operation(number(args[0] as JsonValue, name)))
  const rng = (): SeededRandom => {
    if (!env.random) throw new RuntimeError('HS6011', { name })
    return env.random
  }
  switch (name) {
    case 'seed':
      return read(0, 0, () => env.seed)
    case 'range':
      return read(1, 2, ([first, second]) => {
        const a = second === undefined ? 0 : number(first as JsonValue, name)
        const b = number((second === undefined ? first : second) as JsonValue, name)
        if (!Number.isInteger(a) || !Number.isInteger(b) || b - a > 10_000)
          throw new RuntimeError('HS6014', { name })
        return Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i)
      })
    case 'len':
      return read(1, 1, ([value]) => {
        if (typeof value === 'string') return [...value].length
        if (Array.isArray(value)) return value.length
        if (value !== null && typeof value === 'object') return Object.keys(value).length
        throw new RuntimeError('HS6002', { operation: name })
      })
    case 'min':
    case 'max':
      return read(1, undefined, (args) => {
        const values = args.length === 1 && Array.isArray(args[0]) ? args[0] : args
        if (!values.length) throw new RuntimeError('HS6013', { name })
        let result = number(values[0] as JsonValue, name)
        for (let i = 1; i < values.length; i++) {
          const value = number(values[i] as JsonValue, name)
          result = name === 'min' ? Math.min(result, value) : Math.max(result, value)
        }
        return result
      })
    case 'floor':
      return numeric(Math.floor)
    case 'ceil':
      return numeric(Math.ceil)
    case 'round':
      return numeric((value) => Math.sign(value) * Math.round(Math.abs(value)))
    case 'clamp':
      return read(3, 3, (args) => {
        const x = number(args[0] as JsonValue, name)
        const lo = number(args[1] as JsonValue, name)
        const hi = number(args[2] as JsonValue, name)
        if (lo > hi) throw new RuntimeError('HS6014', { name })
        return Math.min(hi, Math.max(lo, x))
      })
    case 'includes':
      return read(2, 2, (args) => includes(args[0] as JsonValue, args[1] as JsonValue))
    case 'random':
      return { effect: 'random', minArgs: 0, maxArgs: 0, call: () => rng().next() }
    case 'randint':
      return {
        effect: 'random',
        minArgs: 2,
        maxArgs: 2,
        call: (args) =>
          rng().int(number(args[0] as JsonValue, name), number(args[1] as JsonValue, name)),
      }
    case 'sample':
    case 'weighted':
      return {
        effect: 'random',
        minArgs: 2,
        maxArgs: 2,
        call: ([list, arg]) => {
          if (!Array.isArray(list)) throw new RuntimeError('HS6002', { operation: name })
          if (name === 'sample') return rng().sample(list, number(arg as JsonValue, name))
          if (!Array.isArray(arg) || !arg.every((weight) => typeof weight === 'number'))
            throw new RuntimeError('HS6002', { operation: name })
          return rng().weighted(list, arg)
        },
      }
    case 'shuffle':
    case 'pick':
      return {
        effect: 'random',
        minArgs: 1,
        maxArgs: 1,
        call: ([value]) => {
          if (!Array.isArray(value)) throw new RuntimeError('HS6002', { operation: name })
          return name === 'pick' ? rng().pick(value) : rng().shuffle(value)
        },
      }
    default:
      return undefined
  }
}
