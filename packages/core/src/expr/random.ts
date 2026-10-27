import type { JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'

export interface RandomState {
  seed: number
  counter: number
}
const SIZE = 1n << 64n
/** SplitMix64 finalizer, also usable for independently derived action seeds (D65). */
export function mix64(value: bigint): bigint {
  let x = BigInt.asUintN(64, value)
  x = BigInt.asUintN(64, (x ^ (x >> 30n)) * 0xbf58476d1ce4e5b9n)
  x = BigInt.asUintN(64, (x ^ (x >> 27n)) * 0x94d049bb133111ebn)
  return x ^ (x >> 31n)
}
/** Internal sampler separated so rejection can be tested with controlled raw draws. */
export function sampleInteger(a: number, b: number, draw: () => bigint): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a > b)
    throw new RuntimeError('HS6014', { name: 'randint' })
  const width = BigInt(b) - BigInt(a) + 1n
  const limit = SIZE - (SIZE % width)
  let raw: bigint
  do {
    raw = draw()
  } while (raw >= limit)
  return Number(BigInt(a) + (raw % width))
}
export class SeededRandom {
  readonly seed: number
  #counter: number
  constructor({ seed, counter }: RandomState) {
    if (!Number.isSafeInteger(seed) || seed < 0 || !Number.isSafeInteger(counter) || counter < 0)
      throw new RuntimeError('HS6015', {})
    this.seed = seed
    this.#counter = counter
  }
  get state(): RandomState {
    return { seed: this.seed, counter: this.#counter }
  }
  private draw(): bigint {
    if (this.#counter === Number.MAX_SAFE_INTEGER) throw new RuntimeError('HS6015', {})
    this.#counter++
    return mix64(BigInt(this.seed) + BigInt(this.#counter) * 0x9e3779b97f4a7c15n)
  }
  next(): number {
    return Number(this.draw() >> 11n) / 2 ** 53
  }
  int(a: number, b: number): number {
    return sampleInteger(a, b, () => this.draw())
  }
  pick(list: readonly JsonValue[]): JsonValue {
    if (!list.length) throw new RuntimeError('HS6013', { name: 'pick' })
    return list[this.int(0, list.length - 1)] as JsonValue
  }
}
