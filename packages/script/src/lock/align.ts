/** Generic sequence algorithms, independent of lock files and IR. */
export type Pair = [number, number]

/** Myers shortest edit path, with common prefix/suffix removed before tracing. */
export function lcs<T>(a: readonly T[], b: readonly T[]): Pair[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const result: Pair[] = Array.from({ length: start }, (_, i) => [i, i])
  const n = endA - start
  const m = endB - start
  if (n && m) {
    let frontier = new Map<number, number>([[1, 0]])
    const trace: Map<number, number>[] = []
    outer: for (let d = 0; d <= n + m; d++) {
      trace.push(frontier)
      const next = new Map<number, number>()
      for (let k = -d; k <= d; k += 2) {
        const down =
          k === -d || (k !== d && (frontier.get(k - 1) ?? -1) < (frontier.get(k + 1) ?? -1))
        let x = down ? (frontier.get(k + 1) ?? 0) : (frontier.get(k - 1) ?? 0) + 1
        let y = x - k
        while (x < n && y < m && a[start + x] === b[start + y]) {
          x++
          y++
        }
        next.set(k, x)
        if (x >= n && y >= m) {
          const middle: Pair[] = []
          for (let depth = d; depth >= 0; depth--) {
            const previous = trace[depth] ?? new Map<number, number>()
            const diagonal = x - y
            const prevK =
              diagonal === -depth ||
              (diagonal !== depth &&
                (previous.get(diagonal - 1) ?? -1) < (previous.get(diagonal + 1) ?? -1))
                ? diagonal + 1
                : diagonal - 1
            const prevX = previous.get(prevK) ?? 0
            const prevY = prevX - prevK
            while (x > prevX && y > prevY) {
              middle.push([start + --x, start + --y])
            }
            x = prevX
            y = prevY
          }
          result.push(...middle.reverse())
          break outer
        }
      }
      frontier = next
    }
  }
  for (let i = 0; i < a.length - endA; i++) result.push([endA + i, endB + i])
  return result
}

/** Returns bound + 1 when the code-point edit distance exceeds bound. */
export function levenshtein(a: readonly string[], b: readonly string[], bound: number): number {
  if (Math.abs(a.length - b.length) > bound) return bound + 1
  // Trim equal edges as well: long lines with a small typo need very little work.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let n = a.length
  let m = b.length
  while (n > start && m > start && a[n - 1] === b[m - 1]) {
    n--
    m--
  }
  n -= start
  m -= start
  if (!n || !m) return Math.min(bound + 1, Math.max(n, m))
  const infinity = bound + 1
  let previous = new Int32Array(m + 1).fill(infinity)
  let current = new Int32Array(m + 1).fill(infinity)
  for (let j = 0; j <= Math.min(m, bound); j++) previous[j] = j
  for (let i = 1; i <= n; i++) {
    const low = Math.max(1, i - bound)
    const high = Math.min(m, i + bound)
    current[0] = i <= bound ? i : infinity
    if (low > 1) current[low - 1] = infinity
    let minimum = infinity
    for (let j = low; j <= high; j++) {
      const value = Math.min(
        (previous[j] ?? infinity) + 1,
        (current[j - 1] ?? infinity) + 1,
        (previous[j - 1] ?? infinity) + (a[start + i - 1] === b[start + j - 1] ? 0 : 1),
      )
      current[j] = value
      minimum = Math.min(minimum, value)
    }
    if (high < m) current[high + 1] = infinity
    if (minimum > bound) return infinity
    ;[previous, current] = [current, previous]
  }
  return Math.min(infinity, previous[m] ?? infinity)
}

/** Integer ratios avoid float ties; incompatible pairs are excluded by the caller. */
export function fuzzyPairs<A, B>(
  a: readonly A[],
  b: readonly B[],
  textA: (a: A) => string,
  textB: (b: B) => string,
  compatible: (a: A, b: B) => boolean,
): Pair[] {
  const left = a.map((value) => Array.from(textA(value)))
  const right = b.map((value) => Array.from(textB(value)))
  const edges: { i: number; j: number; distance: number; length: number }[] = []
  for (const [i, av] of a.entries())
    for (const [j, bv] of b.entries()) {
      const ac = left[i] ?? []
      const bc = right[j] ?? []
      if (!ac.length || !bc.length || !compatible(av, bv)) continue
      const length = Math.max(ac.length, bc.length)
      const bound = Math.floor((2 * length) / 5)
      if (Math.abs(ac.length - bc.length) > bound) continue
      const distance = levenshtein(ac, bc, bound)
      if (5 * distance <= 2 * length) edges.push({ i, j, distance, length })
    }
  const usedA = new Set<number>()
  const usedB = new Set<number>()
  const result: Pair[] = []
  type Edge = (typeof edges)[number]
  const best = (map: Map<number, { edge: Edge; tied: boolean }>, key: number, edge: Edge): void => {
    const old = map.get(key)
    const compare = old ? edge.distance * old.edge.length - old.edge.distance * edge.length : -1
    if (compare < 0) map.set(key, { edge, tied: false })
    else if (compare === 0 && old) old.tied = true
  }
  for (;;) {
    const bestA = new Map<number, { edge: Edge; tied: boolean }>()
    const bestB = new Map<number, { edge: Edge; tied: boolean }>()
    for (const edge of edges)
      if (!usedA.has(edge.i) && !usedB.has(edge.j)) {
        best(bestA, edge.i, edge)
        best(bestB, edge.j, edge)
      }
    let count = 0
    for (const { edge, tied } of bestA.values()) {
      const other = bestB.get(edge.j)
      if (tied || !other || other.tied || other.edge !== edge) continue
      result.push([edge.i, edge.j])
      usedA.add(edge.i)
      usedB.add(edge.j)
      count++
    }
    if (!count) return result
  }
}
