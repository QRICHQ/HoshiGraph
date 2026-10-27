import { lcs } from './align'
import type { LockEntry, LockFile } from './types'

/** Shared IDs anchor each label; crossing IDs still occur only once, with ours' content. */
export function merge(ours: LockFile, theirs: LockFile): LockFile {
  const preferred = new Map(
    Object.values(ours.labels)
      .flat()
      .map((entry) => [entry.id, entry]),
  )
  const labels: Record<string, LockEntry[]> = Object.create(null)
  for (const label of new Set([...Object.keys(ours.labels), ...Object.keys(theirs.labels)])) {
    const a = ours.labels[label] ?? []
    const b = theirs.labels[label] ?? []
    const entries: LockEntry[] = []
    const seen = new Set<string>()
    const add = (entry: LockEntry): void => {
      if (seen.has(entry.id)) return
      seen.add(entry.id)
      entries.push(preferred.get(entry.id) ?? entry)
    }
    let ai = 0
    let bi = 0
    for (const [i, j] of [
      ...lcs(
        a.map((e) => e.id),
        b.map((e) => e.id),
      ),
      [a.length, b.length] as [number, number],
    ]) {
      while (ai < i) {
        const entry = a[ai++]
        if (entry) add(entry)
      }
      while (bi < j) {
        const entry = b[bi++]
        if (entry) add(entry)
      }
      const anchor = a[i]
      if (anchor) add(anchor)
      ai = i + 1
      bi = j + 1
    }
    labels[label] = entries
  }
  const union = <T>(a: T[], b: T[], key: (value: T) => string): T[] => {
    const seen = new Set<string>()
    return [...a, ...b].filter((value) => {
      const k = key(value)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }
  const liveIds = new Set(
    Object.values(labels)
      .flat()
      .map((entry) => entry.id),
  )
  return {
    version: 1,
    labels,
    tombstones: union(ours.tombstones, theirs.tombstones, (t) => t.id).filter(
      (t) => !liveIds.has(t.id),
    ),
    labelRenames: union(ours.labelRenames, theirs.labelRenames, (r) =>
      JSON.stringify([r.from, r.to]),
    ),
  }
}
