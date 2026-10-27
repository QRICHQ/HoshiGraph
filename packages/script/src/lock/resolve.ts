import { type CompileDiagnostic, CompileDiagnostics } from '../diagnostics'
import { lockDiagnostic, readLocks, tombstone, updates } from './format'
import type { LockInput, LockUpdate } from './types'

/** Pure author-directed resolution; failed validation never emits partial changes. */
export function resolveAmbiguity(
  inputs: LockInput[],
  choice: { id: string; candidate: string | null },
): { locks: LockUpdate[]; diagnostics: CompileDiagnostic[] } {
  const diagnostics = new CompileDiagnostics()
  const locks = readLocks(inputs, diagnostics)
  const finish = (valid: boolean): { locks: LockUpdate[]; diagnostics: CompileDiagnostic[] } => ({
    locks: valid
      ? updates(inputs, new Map([...locks].map(([path, { lock }]) => [path, lock])))
      : [],
    diagnostics: diagnostics.items,
  })
  if (diagnostics.items.some((d) => d.severity === 'error')) return finish(false)
  for (const { lock } of locks.values())
    for (const [label, entries] of Object.entries(lock.labels)) {
      const index = entries.findIndex((e) => e.id === choice.id)
      const entry = entries[index]
      if (!entry) continue
      const candidate = [...locks.values()]
        .flatMap(({ lock }) => lock.tombstones)
        .find((t) => t.id === choice.candidate)
      if (
        !entry.candidates?.length ||
        (choice.candidate !== null && (!entry.candidates.includes(choice.candidate) || !candidate))
      )
        break
      if (candidate && choice.candidate !== null) {
        lock.tombstones.push(tombstone(entry, label, entries[index - 1]?.id ?? null))
        entry.id = candidate.id
        for (const { lock: other } of locks.values()) {
          other.tombstones = other.tombstones.filter((t) => t.id !== candidate.id)
          for (const e of Object.values(other.labels).flat())
            if (e.candidates) {
              e.candidates = e.candidates.filter((id) => id !== candidate.id)
              if (!e.candidates.length) delete e.candidates
            }
        }
      }
      delete entry.candidates
      return finish(true)
    }
  const input = inputs.find((input) => input.text.includes(JSON.stringify(choice.id))) ??
    inputs[0] ?? { path: '', text: '' }
  lockDiagnostic(diagnostics, input, 'HS3103', {}, JSON.stringify(choice.id))
  return finish(false)
}
