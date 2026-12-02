import { expect, it } from 'vitest'
import { RuntimeError } from '../diagnostics'
import { mix64, SeededRandom, sampleInteger } from './random'

const gamma = 0x9e3779b97f4a7c15n
it('matches the SplitMix64 reference vectors and derives floats from the high bits', () => {
  expect(mix64(gamma)).toBe(0xe220a8397b1dcdafn)
  const expected = [
    6457827717110365317n,
    3203168211198807973n,
    9817491932198370423n,
    4593380528125082431n,
    16408922859458223821n,
  ]
  const rng = new SeededRandom({ seed: 1234567, counter: 0 })
  for (const [i, raw] of expected.entries()) {
    expect(mix64(1234567n + BigInt(i + 1) * gamma)).toBe(raw)
    expect(rng.next()).toBe(Number(raw >> 11n) / 2 ** 53)
  }
  expect(rng.state).toEqual({ seed: 1234567, counter: 5 })
  expect(mix64(gamma + (1n << 64n))).toBe(mix64(gamma))
})
it('restores the random stream from its seed and counter and isolates the cursor from external state copies', () => {
  const first = new SeededRandom({ seed: Number.MAX_SAFE_INTEGER, counter: 43 })
  const second = new SeededRandom(first.state)
  const snapshot = first.state
  snapshot.counter = 0
  for (let i = 0; i < 100; i++) {
    expect(first.next()).toBe(second.next())
    expect(first.int(-17, 29)).toBe(second.int(-17, 29))
    expect(first.pick([null, false, 2])).toBe(second.pick([null, false, 2]))
  }
  expect(first.state).toEqual(second.state)
  expect(first.state.counter).toBe(343)
})
it('rolls every value from one to six and advances the counter on each ordinary draw', () => {
  const rng = new SeededRandom({ seed: 0, counter: 0 })
  const values = new Set(Array.from({ length: 6000 }, () => rng.int(1, 6)))
  expect([...values].sort()).toEqual([1, 2, 3, 4, 5, 6])
  expect(rng.state.counter).toBe(6000)
  expect(rng.int(5, 5)).toBe(5)
  expect(rng.pick(['only'])).toBe('only')
  expect(rng.state.counter).toBe(6002)
})
it('uses BigInt for extreme integer range widths and allows rejection sampling to consume multiple draws', () => {
  const m = Number.MAX_SAFE_INTEGER
  const rng = new SeededRandom({ seed: 1, counter: 0 })
  for (let i = 0; i < 1000; i++) {
    const n = rng.int(-m, m)
    expect(Number.isSafeInteger(n)).toBe(true)
    expect(n).toBeGreaterThanOrEqual(-m)
    expect(n).toBeLessThanOrEqual(m)
  }
  expect(sampleInteger(-m, m, () => 0n)).toBe(-m)
  expect(sampleInteger(-m, m, () => 2n * BigInt(m))).toBe(m)
  let draws = 0
  expect(sampleInteger(1, 6, () => (++draws === 1 ? (1n << 64n) - 1n : 5n))).toBe(6)
  expect(draws).toBe(2)
  // A fixed seed whose first full-width draw lies in the rejected tail for this width.
  const rejected = new SeededRandom({ seed: 4137, counter: 0 })
  const width = BigInt(m) + 2n
  const limit = (1n << 64n) - ((1n << 64n) % width)
  let count = 0
  let raw: bigint
  do {
    count++
    raw = mix64(4137n + BigInt(count) * gamma)
  } while (raw >= limit)
  expect(count).toBeGreaterThan(1)
  expect(rejected.int(-1, m)).toBe(Number(-1n + (raw % width)))
  expect(rejected.state.counter).toBe(count)
})
it.each([
  [1.5, 2],
  [2, 1],
  [0, Infinity],
  [NaN, 1],
  [-(2 ** 53), 0],
])('rejects the invalid random range %j without advancing the counter', (a, b) => {
  const rng = new SeededRandom({ seed: 0, counter: 0 })
  expect(() => rng.int(a, b)).toThrow(expect.objectContaining({ code: 'HS6014' }))
  expect(rng.state.counter).toBe(0)
})
it('rejects invalid seeds, invalid counters and exhausted counters and skips draws for empty lists', () => {
  for (const n of [-1, 1.5, Infinity, NaN, 2 ** 53]) {
    expect(() => new SeededRandom({ seed: n, counter: 0 })).toThrow(RuntimeError)
    expect(() => new SeededRandom({ seed: 0, counter: n })).toThrow(RuntimeError)
  }
  const rng = new SeededRandom({ seed: 0, counter: 0 })
  expect(() => rng.pick([])).toThrow(RuntimeError)
  expect(rng.state.counter).toBe(0)
  const end = new SeededRandom({ seed: 0, counter: Number.MAX_SAFE_INTEGER - 1 })
  end.next()
  expect(() => end.next()).toThrow(expect.objectContaining({ code: 'HS6015' }))
  expect(end.state.counter).toBe(Number.MAX_SAFE_INTEGER)
})

it.each([
  ['the main stream', 'main', 'edabc', 'bdcea', 'e', -11],
  ['a named Unicode stream', 'logic.生成:3', 'eabcd', 'edbac', 'd', 50],
] as const)(
  'matches fixed draw vectors and counts for %s',
  (_name, name, shuffled, sampled, weighted, integer) => {
    const root = new SeededRandom({ seed: 1234567, counter: 0 })
    const rng = root.stream(name)
    const list = Object.freeze([...'abcde'])
    const count = () => (name === 'main' ? root.state.counter : root.state.streams?.[name])
    expect(root.state).not.toHaveProperty('streams')
    expect(rng.shuffle(list).join('')).toBe(shuffled)
    expect(count()).toBe(4)
    expect(rng.sample(list, 5).join('')).toBe(sampled)
    expect(count()).toBe(9)
    expect(rng.weighted(list, [0, 2, 0, 5, 3])).toBe(weighted)
    expect(count()).toBe(10)
    expect(rng.int(-100, 100)).toBe(integer)
    expect(count()).toBe(11)
  },
)

it('isolates interleaved streams, including keyed names and object prototype keys', () => {
  const fresh = () => new SeededRandom({ seed: 42, counter: 0 })
  const root = fresh()
  expect(root.stream('main')).toBe(root)
  const a = root.stream('__proto__')
  const b = root.stream('logic.生成', 3)
  const expected = fresh().stream('logic.生成:3')
  const main = fresh()
  const proto = fresh().stream('__proto__')
  for (let i = 0; i < 6; i++) {
    expect(b.next()).toBe(expected.next())
    expect(root.next()).toBe(main.next())
    expect(a.next()).toBe(proto.next())
    expect(a.next()).toBe(proto.next())
  }
  expect(root.state.streams).toEqual({ ['__proto__']: 12, 'logic.生成:3': 6 })
  const saved = root.state
  if (saved.streams) saved.streams['logic.生成:3'] = 99
  expect(b.next()).toBe(expected.next())
})

it('rejects malformed names and invalid distributions before drawing', () => {
  const rng = new SeededRandom({ seed: 42, counter: 0 })
  for (const id of ['', '.vn', 'vn.', 'vn..vary', '3', 'x:', 'x:a b', 'x\n'])
    expect(() => rng.stream(id)).toThrow(RuntimeError)
  for (const key of ['', 'two words', NaN, Infinity, -Infinity])
    expect(() => rng.stream('logic.生成:3', key)).toThrow(
      expect.objectContaining({ code: 'HS6052' }),
    )
  for (const weights of [
    [1],
    [1, -1],
    [0, 0],
    [Infinity, 1],
    [NaN, 1],
    [Number.MAX_VALUE, Number.MAX_VALUE],
  ])
    expect(() => rng.weighted(['a', 'b'], weights)).toThrow(RuntimeError)
  for (const n of [-1, 1.5, 3]) expect(() => rng.sample([1, 2], n)).toThrow(RuntimeError)
  expect(rng.shuffle([])).toEqual([])
  expect(rng.stream('empty').sample([1], 0)).toEqual([])
  expect(rng.state).toEqual({ seed: 42, counter: 0 })
})

it('uses the last positive weight when a subnormal product rounds up to the total', () => {
  const rng = new SeededRandom({ seed: 0, counter: 0 })
  // The first draw is above 0.5, so multiplying by the smallest subnormal rounds up.
  expect(rng.weighted(['zero', 'selected', 'trailing'], [0, Number.MIN_VALUE, 0])).toBe('selected')
  expect(rng.state.counter).toBe(1)
})
