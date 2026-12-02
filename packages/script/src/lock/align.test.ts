import { expect, it } from 'vitest'
import { randomGenerator } from '../test-support'
import { fuzzyPairs, lcs, levenshtein } from './align'

it('matches Myers alignment to a dynamic programming reference on small sequences and preserves common prefixes and suffixes', () => {
  const random = randomGenerator(20261027)
  for (let iteration = 0; iteration < 500; iteration++) {
    const a = Array.from({ length: Math.floor(random() * 18) }, () => Math.floor(random() * 5))
    const b = Array.from({ length: Math.floor(random() * 18) }, () => Math.floor(random() * 5))
    const rows = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0))
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) {
        const row = rows[i]
        if (row)
          row[j] =
            a[i - 1] === b[j - 1]
              ? (rows[i - 1]?.[j - 1] ?? 0) + 1
              : Math.max(rows[i - 1]?.[j] ?? 0, row[j - 1] ?? 0)
      }
    const pairs = lcs(a, b)
    expect(pairs.length, `iteration ${iteration}`).toBe(rows[a.length]?.[b.length])
    pairs.forEach(([i, j], k) => {
      expect(a[i]).toBe(b[j])
      expect(i).toBeGreaterThan(pairs[k - 1]?.[0] ?? -1)
      expect(j).toBeGreaterThan(pairs[k - 1]?.[1] ?? -1)
    })
  }
})
it('matches bounded code point edit distance to the full reference including length bounds and empty strings', () => {
  const random = randomGenerator(7312)
  const alphabet = ['甲', '乙', '🌟', 'a']
  for (let iteration = 0; iteration < 250; iteration++) {
    const a = Array.from(
      { length: Math.floor(random() * 15) },
      () => alphabet[Math.floor(random() * alphabet.length)] ?? '',
    )
    const b = Array.from(
      { length: Math.floor(random() * 15) },
      () => alphabet[Math.floor(random() * alphabet.length)] ?? '',
    )
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (const [i, char] of a.entries()) {
      const next = [i + 1]
      for (const [j, other] of b.entries())
        next.push(
          Math.min(
            (row[j + 1] ?? 0) + 1,
            (next[j] ?? 0) + 1,
            (row[j] ?? 0) + (char === other ? 0 : 1),
          ),
        )
      row = next
    }
    const distance = row[b.length] ?? 0
    for (let bound = 0; bound < 8; bound++)
      expect(levenshtein(a, b, bound), `iteration ${iteration}, bound ${bound}`).toBe(
        Math.min(distance, bound + 1),
      )
  }
})
it('pairs only unique mutual best fuzzy matches, repeats after removing pairs and includes the exact 60 percent threshold', () => {
  const pairs = (a: string[], b: string[]): [number, number][] =>
    fuzzyPairs(
      a,
      b,
      (v) => v,
      (v) => v,
      () => true,
    )
  expect(pairs(['abcd', 'abce'], ['abcd', 'abcf'])).toEqual([
    [0, 0],
    [1, 1],
  ])
  expect(pairs(['abcd', 'abce'], ['abcf'])).toEqual([])
  expect(pairs(['abcde'], ['abcXY'])).toEqual([[0, 0]])
  expect(pairs(['abcde'], ['abXYZ'])).toEqual([])
  expect(pairs([''], [''])).toEqual([])
  expect(pairs(['🌟🌟🌟甲乙'], ['🌟🌟🌟丙丁'])).toEqual([[0, 0]])
})
