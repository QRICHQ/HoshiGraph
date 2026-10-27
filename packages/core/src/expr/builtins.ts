import type { JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import type { EvalFunction } from './evaluate'
import type { SeededRandom } from './random'
import { includes, number } from './values'

export function builtin(name: string, random?: SeededRandom): EvalFunction | undefined {
  const read = (
    minArgs: number,
    maxArgs: number | undefined,
    call: EvalFunction['call'],
  ): EvalFunction => ({ effect: 'read', minArgs, maxArgs, call })
  const numeric = (operation: (value: number) => number): EvalFunction =>
    read(1, 1, (args) => operation(number(args[0] as JsonValue, name)))
  const rng = (): SeededRandom => {
    if (!random) throw new RuntimeError('HS6011', { name })
    return random
  }
  switch (name) {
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
    case 'pick':
      return {
        effect: 'random',
        minArgs: 1,
        maxArgs: 1,
        call: ([value]) => {
          if (!Array.isArray(value)) throw new RuntimeError('HS6002', { operation: name })
          return rng().pick(value)
        },
      }
    default:
      return undefined
  }
}
