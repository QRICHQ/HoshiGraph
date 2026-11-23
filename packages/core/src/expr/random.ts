import { fnv1a64, isIdentifier } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'

export interface RandomState {
  seed: number
  counter: number
  streams?: Record<string, number>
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
function validKey(key: string | number): boolean {
  if (typeof key === 'number') return Number.isFinite(key)
  return typeof key === 'string' && key !== '' && !/\s/u.test(key)
}
export function isStreamName(name: string): boolean {
  const colon = name.indexOf(':')
  if (colon >= 0 && !validKey(name.slice(colon + 1))) return false
  return (colon < 0 ? name : name.slice(0, colon)).split('.').every(isIdentifier)
}

export interface Random {
  next(): number
  int(a: number, b: number): number
  pick<T>(list: readonly T[]): T
  shuffle<T>(list: readonly T[]): T[]
  sample<T>(list: readonly T[], n: number): T[]
  weighted<T>(list: readonly T[], weights: readonly number[]): T
  stream(name: string, key?: string | number): Random
}

class RandomCursor implements Random {
  constructor(
    private readonly draw: () => bigint,
    readonly stream: Random['stream'],
  ) {}
  next(): number {
    return Number(this.draw() >> 11n) / 2 ** 53
  }
  int(a: number, b: number): number {
    return sampleInteger(a, b, this.draw)
  }
  pick<T>(list: readonly T[]): T {
    if (!list.length) throw new RuntimeError('HS6013', { name: 'pick' })
    return list[this.int(0, list.length - 1)] as T
  }
  shuffle<T>(list: readonly T[]): T[] {
    const result = [...list]
    for (let i = result.length - 1; i > 0; i--) {
      const j = this.int(0, i)
      ;[result[i], result[j]] = [result[j] as T, result[i] as T]
    }
    return result
  }
  sample<T>(list: readonly T[], n: number): T[] {
    if (!Number.isInteger(n) || n < 0 || n > list.length)
      throw new RuntimeError('HS6014', { name: 'sample' })
    const result = [...list]
    for (let k = 0; k < n; k++) {
      const j = this.int(k, result.length - 1)
      ;[result[k], result[j]] = [result[j] as T, result[k] as T]
    }
    return result.slice(0, n)
  }
  weighted<T>(list: readonly T[], weights: readonly number[]): T {
    if (list.length !== weights.length) throw new RuntimeError('HS6014', { name: 'weighted' })
    let total = 0
    let lastPositive = -1
    for (const [i, weight] of weights.entries()) {
      if (!Number.isFinite(weight) || weight < 0)
        throw new RuntimeError('HS6014', { name: 'weighted' })
      total += weight
      if (weight > 0) lastPositive = i
    }
    if (!Number.isFinite(total) || total <= 0)
      throw new RuntimeError('HS6014', { name: 'weighted' })
    const r = this.next() * total
    let sum = 0
    for (const [i, weight] of weights.entries()) {
      sum += weight
      if (sum > r) return list[i] as T
    }
    return list[lastPositive] as T
  }
}

export class SeededRandom extends RandomCursor {
  readonly seed: number
  #counter: number
  #streams?: Map<string, number>
  #advanced = false
  constructor({ seed, counter, streams }: RandomState) {
    super(
      () => this.#draw(BigInt(seed)),
      (name, key) => {
        const id = key === undefined ? name : `${name}:${key}`
        if (
          typeof name !== 'string' ||
          !isStreamName(name) ||
          (key !== undefined && !validKey(key))
        )
          throw new RuntimeError('HS6052', { name: id })
        // Explicit main aliases the original cursor; stream names are absolute on every cursor.
        if (id === 'main') return this
        const streamSeed = mix64(BigInt(seed) ^ BigInt(`0x${fnv1a64(id)}`))
        return new RandomCursor(() => this.#draw(streamSeed, id), this.stream)
      },
    )
    if (!Number.isSafeInteger(seed) || seed < 0 || !Number.isSafeInteger(counter) || counter < 0)
      throw new RuntimeError('HS6015', {})
    this.seed = seed
    this.#counter = counter
    if (streams) {
      this.#streams = new Map(Object.entries(streams))
      for (const [name, count] of this.#streams)
        if (name === 'main' || !isStreamName(name) || !Number.isSafeInteger(count) || count < 0)
          throw new RuntimeError('HS6015', {})
    }
  }
  get advanced(): boolean {
    return this.#advanced
  }
  get state(): RandomState {
    return {
      seed: this.seed,
      counter: this.#counter,
      ...(this.#streams && { streams: Object.fromEntries(this.#streams) }),
    }
  }
  #draw(seed: bigint, name?: string): bigint {
    const count = name === undefined ? this.#counter : (this.#streams?.get(name) ?? 0)
    if (count === Number.MAX_SAFE_INTEGER) throw new RuntimeError('HS6015', {})
    const next = count + 1
    if (name === undefined) this.#counter = next
    else {
      this.#streams ??= new Map()
      this.#streams.set(name, next)
    }
    this.#advanced = true
    return mix64(seed + BigInt(next) * 0x9e3779b97f4a7c15n)
  }
}
