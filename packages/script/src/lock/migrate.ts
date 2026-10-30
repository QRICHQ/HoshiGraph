import { type CompileDiagnostics, DiagnosticMessages } from '../diagnostics'
import type { IRProgram } from '../ir/types'
import type { TextRange } from '../syntax/kinds'
import { fuzzyPairs, lcs } from './align'
import {
  emptyLock,
  entryFields,
  lockDiagnostic,
  lockPath,
  type ParsedLock,
  sourcePath,
  tombstone,
  updates,
} from './format'
import { freshId } from './id'
import type { Subject } from './subject'
import type {
  IdChange,
  IdReport,
  LabelRename,
  LockEntry,
  LockFile,
  LockUpdate,
  Tombstone,
} from './types'

interface Old {
  entry: LockEntry
  path: string
  label: string
  prev: string | null
}
interface Section {
  path: string
  entries: Old[]
}
interface Dead {
  entry: Tombstone
  path: string
}
const key = (entry: Pick<LockEntry, 'kind' | 'sig' | 'textHash'>): string =>
  JSON.stringify([entry.kind, entry.sig, entry.textHash ?? null])
function group<T>(values: readonly T[], key: (value: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const value of values) {
    const k = key(value)
    const list = groups.get(k) ?? []
    list.push(value)
    groups.set(k, list)
  }
  return groups
}

interface MigrationInput {
  program: IRProgram
  subjects: Subject[]
  previous: ReadonlyMap<string, ParsedLock>
  labelRanges: ReadonlyMap<string, TextRange>
  gameVersion?: string
}

const renameMaps = new WeakMap<readonly LabelRename[], Map<string, string>>()

export function renameLabel(
  name: string,
  exists: (label: string) => boolean,
  renames: readonly LabelRename[],
): string {
  if (exists(name)) return name
  let explicit = renameMaps.get(renames)
  if (!explicit) {
    explicit = new Map<string, string>()
    for (const record of renames)
      if (!explicit.has(record.from)) explicit.set(record.from, record.to)
    renameMaps.set(renames, explicit)
  }
  const visited = new Set<string>()
  let candidate = name
  while (!visited.has(candidate)) {
    visited.add(candidate)
    let next = explicit.get(candidate)
    if (!next && candidate.includes('.')) {
      const dot = candidate.indexOf('.')
      const global = explicit.get(candidate.slice(0, dot))
      if (global && !exists(candidate.slice(0, dot))) next = global + candidate.slice(dot)
    }
    if (!next) break
    candidate = next
    if (exists(candidate)) return candidate
  }
  return name
}

export function migrate(
  { program, subjects, previous, labelRanges, gameVersion }: MigrationInput,
  diagnostics: CompileDiagnostics,
): { locks: LockUpdate[]; ids: IdReport } {
  const ids: IdReport = { changes: [], ambiguities: [] }
  const labels = Object.keys(program.labels)
  const currentLabels = new Set(labels)
  const labelFiles = new Map(
    labels.map((label) => [label, program.files[program.labels[label]?.src.f ?? -1] ?? '']),
  )
  const order = new Map(labels.map((label, i) => [label, i]))
  subjects.sort(
    (a, b) =>
      (order.get(a.label) ?? 0) - (order.get(b.label) ?? 0) ||
      a.src.s - b.src.s ||
      (a.kind === 'node' ? -1 : b.kind === 'node' ? 1 : 0),
  )
  const newLabels = group(subjects, (subject) => subject.label)
  const renames: { record: LabelRename; path: string }[] = []
  const renameSeen = new Set<string>()
  for (const [path, { lock }] of previous)
    for (const record of lock.labelRenames) {
      const k = JSON.stringify([record.from, record.to])
      if (!renameSeen.has(k)) {
        renames.push({ record, path })
        renameSeen.add(k)
      }
    }
  program.renames = renames.map(({ record }) => ({ ...record }))
  const rename = (name: string): string =>
    renameLabel(name, (label) => currentLabels.has(label), program.renames)
  const sections = new Map<string, Section[]>()
  const old: Old[] = []
  let dead: Dead[] = []
  for (const [path, { lock }] of previous) {
    for (const [originalLabel, entries] of Object.entries(lock.labels)) {
      const label = rename(originalLabel)
      const sequence = entries.map((entry, i) => ({
        entry,
        path,
        label,
        prev: entries[i - 1]?.id ?? null,
      }))
      old.push(...sequence)
      const list = sections.get(label) ?? []
      list.push({ path, entries: sequence })
      sections.set(label, list)
    }
    dead.push(
      ...lock.tombstones.map((entry) => ({
        path,
        entry: { ...entry, label: rename(entry.label) },
      })),
    )
  }
  const matches = new Map<Subject, { entry: LockEntry; type?: 'moved' | 'revived' }>()
  const matchedOld = new Set<Old>()
  const candidates = new Map<Subject, string[]>()
  const match = (subject: Subject, previous: Old, moved = false): void => {
    matches.set(subject, {
      entry: previous.entry,
      ...(moved ? { type: 'moved' as const } : {}),
    })
    matchedOld.add(previous)
  }
  // Steps 1–3: renamed label sections, exact anchors, then fuzzy pairs within each gap.
  for (const [label, list] of sections) {
    const owner = lockPath(labelFiles.get(label) ?? '')
    const primary = list.find((section) => section.path === owner) ?? list[0]
    if (list.length > 1)
      for (const section of list) {
        const input = previous.get(section.path)?.input
        if (input) lockDiagnostic(diagnostics, input, 'HS3004', { label }, JSON.stringify(label))
      }
    if (!primary) continue
    const a = primary.entries
    const b = newLabels.get(label) ?? []
    const anchors = lcs(
      a.map((e) => key(e.entry)),
      b.map(key),
    )
    for (const [i, j] of anchors) {
      const left = a[i]
      const right = b[j]
      if (left && right) match(right, left)
    }
    let ai = 0
    let bi = 0
    for (const [i, j] of [...anchors, [a.length, b.length] as [number, number]]) {
      const left = a.slice(ai, i).filter((e) => e.entry.textHash !== undefined)
      const right = b.slice(bi, j).filter((e) => e.textHash !== undefined)
      for (const [x, y] of fuzzyPairs(
        left,
        right,
        (e) => e.entry.text ?? '',
        (e) => e.text ?? '',
        (a, b) => a.entry.kind === b.kind && (b.kind !== 'node' || a.entry.op === b.op),
      )) {
        const before = left[x]
        const after = right[y]
        if (before && after) match(after, before)
      }
      ai = i + 1
      bi = j + 1
    }
  }
  // Hints do not modify identity or infer a rename.
  for (const file of program.files) {
    const missing = [...sections]
      .filter(
        ([label, list]) =>
          !currentLabels.has(label) &&
          list.some((s) => s.path === lockPath(file) && s.entries.length),
      )
      .map(([label]) => label)
    const added = labels.filter(
      (label) =>
        labelFiles.get(label) === file && !sections.get(label)?.some((s) => s.entries.length),
    )
    if (missing.length === 1 && added.length === 1) {
      const from = missing[0]
      const to = added[0]
      if (from && to) {
        const range = labelRanges.get(to)
        if (range) diagnostics.report(file, { range }, 'HS3102', { from, to })
      }
    }
  }
  // Step 4: project-wide groups (including secondary sections and crossed anchors).
  const unmatchedOld = group(
    old.filter((e) => !matchedOld.has(e) && e.entry.textHash !== undefined),
    (e) => key(e.entry),
  )
  const unmatchedNew = group(
    subjects.filter((e) => !matches.has(e) && e.textHash !== undefined),
    key,
  )
  for (const [k, newEntries] of unmatchedNew) {
    const oldEntries = unmatchedOld.get(k) ?? []
    if (oldEntries.length === 1 && newEntries.length === 1) {
      const a = oldEntries[0]
      const b = newEntries[0]
      if (a && b) match(b, a, true)
    } else if (oldEntries.length) {
      const choices = oldEntries.map((e) => e.entry.id).sort()
      for (const subject of newEntries) candidates.set(subject, choices)
    }
  }
  // Reserve every old identity, including revived and subsequently discarded orphan IDs.
  const used = new Set([...old.map((e) => e.entry.id), ...dead.map((d) => d.entry.id)])
  // Step 5: revival requires a unique eligible subject and a unique tombstone per key.
  const deadGroups = group(dead, (d) => key(d.entry))
  const eligible = group(
    subjects.filter((s) => !matches.has(s) && !candidates.has(s) && s.textHash !== undefined),
    key,
  )
  dead = dead.filter((d) => {
    const k = key(d.entry)
    const subjects = eligible.get(k) ?? []
    const subject = subjects[0]
    if (deadGroups.get(k)?.length === 1 && subjects.length === 1 && subject) {
      matches.set(subject, { entry: d.entry, type: 'revived' })
      return false
    }
    return true
  })
  // Step 6: old sequence predecessor chains survive deletion, including chains of tombstones.
  for (const before of old)
    if (!matchedOld.has(before)) {
      dead.push({
        path: before.path,
        entry: tombstone(before.entry, before.label, before.prev, gameVersion),
      })
      ids.changes.push({
        type: 'removed',
        id: before.entry.id,
        file: sourcePath(before.path),
        label: before.label,
      })
    }
  const next = new Map<string, LockFile>()
  const get = (path: string): LockFile => {
    let lock = next.get(path)
    if (!lock) {
      lock = emptyLock()
      next.set(path, lock)
    }
    return lock
  }
  const sourceLocks = new Set(program.files.map(lockPath))
  const retainedDead = new Map<string, Tombstone>()
  for (const { path, entry } of dead) {
    const file = labelFiles.get(entry.label)
    const destination =
      file === undefined ? (sourceLocks.has(path) ? path : undefined) : lockPath(file)
    if (destination !== undefined) {
      get(destination).tombstones.push(entry)
      retainedDead.set(entry.id, entry)
    }
  }
  for (const { record, path } of renames) {
    const file = labelFiles.get(record.to) ?? labelFiles.get(rename(record.to))
    // Inactive records must survive too, even without a current target definition.
    get(file === undefined ? path : lockPath(file)).labelRenames.push(record)
  }
  const ordinals = new Map<string, number>()
  for (const subject of subjects) {
    const k = JSON.stringify([subject.label, key(subject)])
    const n = ordinals.get(k) ?? 0
    ordinals.set(k, n + 1)
    const before = matches.get(subject)
    const id = before?.entry.id ?? freshId(subject.label, subject, n, used)
    subject.target.id = id
    const choices = (candidates.get(subject) ?? before?.entry.candidates ?? []).filter((id) =>
      retainedDead.has(id),
    )
    const entry: LockEntry = {
      id,
      ...entryFields(subject),
      ...(choices.length ? { candidates: [...new Set(choices)].sort() } : {}),
    }
    const lock = get(lockPath(subject.file))
    const entries = lock.labels[subject.label] ?? []
    entries.push(entry)
    lock.labels[subject.label] = entries
    const textChanged = before !== undefined && before.entry.textHash !== subject.textHash
    const sigChanged = before !== undefined && before.entry.sig !== subject.sig
    const type: IdChange['type'] | undefined = !before
      ? 'added'
      : (before.type ?? (textChanged || sigChanged ? 'changed' : undefined))
    if (type)
      ids.changes.push({
        type,
        id,
        file: subject.file,
        label: subject.label,
        ...(before ? { textChanged, sigChanged } : {}),
      })
    if (entry.candidates) {
      ids.ambiguities.push({
        id,
        file: subject.file,
        label: subject.label,
        src: subject.src,
        ...(subject.text === undefined ? {} : { text: subject.text }),
        candidates: entry.candidates.map((id) => {
          const dead = retainedDead.get(id)
          return {
            id,
            label: dead?.label ?? '',
            ...(dead?.text === undefined ? {} : { text: dead.text }),
          }
        }),
      })
      diagnostics.report(
        subject.file,
        { range: { start: subject.src.s, end: subject.src.e } },
        'HS3101',
        {},
      )
    }
  }
  // All four kinds share one project-wide namespace, disjoint from tombstones.
  const assigned = new Set(retainedDead.keys())
  for (const subject of subjects) {
    const id = subject.target.id
    if (assigned.has(id)) throw new Error(DiagnosticMessages.duplicateId({ id }))
    assigned.add(id)
  }
  return {
    locks: updates(
      [...previous.values()].map(({ input }) => input),
      next,
    ),
    ids,
  }
}
