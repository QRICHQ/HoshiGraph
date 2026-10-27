import {
  type CompileDiagnostic,
  CompileDiagnostics,
  type CompilerCode,
  type MessageParameters,
} from '../diagnostics'
import { idPattern } from './id'
import { merge } from './merge'
import type { LockEntry, LockFile, LockInput, LockUpdate, Tombstone } from './types'

export function lockPath(sourcePath: string): string {
  return `${sourcePath}.lock`
}
/** Inverse of lockPath for caller-provided lock paths. */
export function sourcePath(path: string): string {
  return path.slice(0, -'.lock'.length)
}

export interface ParsedLock {
  input: LockInput
  lock: LockFile
}

export function emptyLock(): LockFile {
  return { version: 1, labels: Object.create(null), tombstones: [], labelRenames: [] }
}

/** Locate the containing line when a structural error has an identifiable value/key. */
export function lockDiagnostic<K extends CompilerCode>(
  sink: CompileDiagnostics,
  input: LockInput,
  code: K,
  params: MessageParameters<K>,
  needle?: string,
  after = 0,
): void {
  const offset = needle === undefined ? -1 : input.text.indexOf(needle, after)
  const start = offset < 0 ? 0 : input.text.lastIndexOf('\n', offset) + 1
  const newline = offset < 0 ? -1 : input.text.indexOf('\n', offset)
  const end =
    offset < 0 ? Math.min(1, input.text.length) : newline < 0 ? input.text.length : newline
  sink.report(input.path, { range: { start, end } }, code, params)
}

/** Fixed field ordering also removes internal metadata and tombstone candidates. */
export function entryFields(entry: Omit<LockEntry, 'id'>): Omit<LockEntry, 'id' | 'candidates'> {
  return {
    kind: entry.kind,
    ...(entry.op === undefined ? {} : { op: entry.op }),
    sig: entry.sig,
    ...(entry.textHash === undefined ? {} : { textHash: entry.textHash }),
    ...(entry.text === undefined ? {} : { text: entry.text }),
  }
}
export function tombstone(
  entry: LockEntry,
  label: string,
  prev: string | null,
  removedIn?: string,
): Tombstone {
  return {
    id: entry.id,
    label,
    ...entryFields(entry),
    prev,
    ...(removedIn === undefined ? {} : { removedIn }),
  }
}
export function serialize(lock: LockFile): string {
  const labels = Object.entries(lock.labels)
  const lines = ['{', '  "version": 1,']
  if (!labels.length) lines.push('  "labels": {},')
  else {
    lines.push('  "labels": {')
    labels.forEach(([label, entries], index) => {
      const comma = index + 1 < labels.length ? ',' : ''
      if (!entries.length) lines.push(`    ${JSON.stringify(label)}: []${comma}`)
      else {
        lines.push(`    ${JSON.stringify(label)}: [`)
        entries.forEach((e, i) => {
          lines.push(
            `      ${JSON.stringify({ id: e.id, ...entryFields(e), ...(e.candidates?.length ? { candidates: e.candidates } : {}) })}${i + 1 < entries.length ? ',' : ''}`,
          )
        })
        lines.push(`    ]${comma}`)
      }
    })
    lines.push('  },')
  }
  const array = (key: string, values: unknown[], comma: string): void => {
    if (!values.length) lines.push(`  "${key}": []${comma}`)
    else {
      lines.push(`  "${key}": [`)
      values.forEach((value, i) => {
        lines.push(`    ${JSON.stringify(value)}${i + 1 < values.length ? ',' : ''}`)
      })
      lines.push(`  ]${comma}`)
    }
  }
  array(
    'tombstones',
    lock.tombstones.map((t) => tombstone(t, t.label, t.prev, t.removedIn)),
    ',',
  )
  array(
    'labelRenames',
    lock.labelRenames.map((r) => ({ from: r.from, to: r.to })),
    '',
  )
  return `${lines.join('\n')}\n}\n`
}
export function updates(
  previous: readonly LockInput[],
  next: ReadonlyMap<string, LockFile>,
): LockUpdate[] {
  const old = new Map(previous.map((input) => [input.path, input.text]))
  return [...new Set([...old.keys(), ...next.keys()])].sort().flatMap((path) => {
    const lock = next.get(path)
    const text =
      lock &&
      (Object.values(lock.labels).some((e) => e.length) ||
        lock.tombstones.length ||
        lock.labelRenames.length)
        ? serialize(lock)
        : null
    return (old.get(path) ?? null) === text ? [] : [{ path, text }]
  })
}

type RecordValue = Record<string, unknown>
const object = (value: unknown): value is RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const hash = (value: unknown): boolean => typeof value === 'string' && /^[0-9a-f]{16}$/.test(value)
class Invalid extends Error {
  constructor(
    readonly reason: 'json' | 'shape' | 'id' | 'version',
    readonly needle?: string,
  ) {
    super(reason)
  }
}
function validate(value: unknown): LockFile {
  const shape = (condition: unknown, needle?: string): void => {
    if (!condition) throw new Invalid('shape', needle)
  }
  const id = (value: unknown): void => {
    if (typeof value !== 'string' || !idPattern.test(value))
      throw new Invalid('id', JSON.stringify(value))
  }
  if (!object(value)) throw new Invalid('shape')
  if (!Object.hasOwn(value, 'version')) throw new Invalid('shape', 'version')
  if (value.version !== 1) throw new Invalid('version', '"version"')
  shape(
    Object.keys(value).every((k) =>
      ['version', 'labels', 'tombstones', 'labelRenames'].includes(k),
    ),
  )
  if (
    !object(value.labels) ||
    !Array.isArray(value.tombstones) ||
    !Array.isArray(value.labelRenames)
  )
    throw new Invalid('shape')
  const entry = (e: unknown, dead: boolean): void => {
    if (!object(e)) throw new Invalid('shape', JSON.stringify(e))
    id(e.id)
    const needle = JSON.stringify(e.id)
    const fields = [
      'id',
      'kind',
      'op',
      'sig',
      'textHash',
      'text',
      ...(dead ? ['label', 'prev', 'removedIn'] : ['candidates']),
    ]
    shape(
      Object.keys(e).every((k) => fields.includes(k)),
      needle,
    )
    shape(['node', 'item', 'branch', 'handler'].includes(String(e.kind)) && hash(e.sig), needle)
    shape(
      e.kind === 'node' ? typeof e.op === 'string' && e.op.length > 0 : e.op === undefined,
      needle,
    )
    shape(
      e.textHash === undefined
        ? e.text === undefined
        : hash(e.textHash) &&
            typeof e.text === 'string' &&
            (e.kind === 'node' || e.kind === 'item'),
      needle,
    )
    if (dead) {
      shape(
        typeof e.label === 'string' &&
          (e.removedIn === undefined || typeof e.removedIn === 'string'),
        needle,
      )
      if (e.prev !== null) id(e.prev)
    } else if (e.candidates !== undefined) {
      shape(Array.isArray(e.candidates), needle)
      for (const candidate of e.candidates as unknown[]) id(candidate)
    }
  }
  for (const [label, entries] of Object.entries(value.labels)) {
    if (!Array.isArray(entries)) throw new Invalid('shape', JSON.stringify(label))
    for (const e of entries) entry(e, false)
  }
  for (const e of value.tombstones) entry(e, true)
  for (const r of value.labelRenames)
    shape(
      object(r) &&
        Object.keys(r).length === 2 &&
        typeof r.from === 'string' &&
        typeof r.to === 'string',
      '"labelRenames"',
    )
  return value as unknown as LockFile
}

/** Build complete ours/theirs documents, including common lines; diff3 bases are ignored. */
function split(text: string): [string, string] | undefined {
  const ours: string[] = []
  const theirs: string[] = []
  let state: 'common' | 'ours' | 'base' | 'theirs' = 'common'
  let conflict = false
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('<<<<<<< ')) {
      if (state !== 'common') throw new Invalid('json', line)
      state = 'ours'
      conflict = true
    } else if (line.startsWith('||||||| ')) {
      if (state !== 'ours') throw new Invalid('json', line)
      state = 'base'
    } else if (line === '=======') {
      if (state !== 'ours' && state !== 'base') throw new Invalid('json', line)
      state = 'theirs'
    } else if (line.startsWith('>>>>>>> ')) {
      if (state !== 'theirs') throw new Invalid('json', line)
      state = 'common'
    } else {
      if (state === 'common' || state === 'ours') ours.push(line)
      if (state === 'common' || state === 'theirs') theirs.push(line)
    }
  }
  if (state !== 'common') throw new Invalid('json', '<<<<<<< ')
  return conflict ? [ours.join('\n'), theirs.join('\n')] : undefined
}
export function parse(
  text: string,
  path = '',
): { lock?: LockFile; diagnostics: CompileDiagnostic[] } {
  const diagnostics = new CompileDiagnostics()
  const input = { path, text }
  const json = (source: string): LockFile => {
    let value: unknown
    try {
      value = JSON.parse(source)
    } catch (error) {
      const position =
        error instanceof Error ? /position (\d+)/.exec(error.message)?.[1] : undefined
      const offset = position === undefined ? undefined : Number(position)
      const line =
        offset === undefined
          ? undefined
          : source.slice(
              source.lastIndexOf('\n', offset) + 1,
              source.indexOf('\n', offset) < 0 ? source.length : source.indexOf('\n', offset),
            )
      throw new Invalid('json', line)
    }
    return validate(value)
  }
  try {
    const sides = split(text)
    const lock = sides ? merge(json(sides[0]), json(sides[1])) : json(text)
    if (sides) lockDiagnostic(diagnostics, input, 'HS3002', {}, '<<<<<<< ')
    return { lock, diagnostics: diagnostics.items }
  } catch (error) {
    if (!(error instanceof Invalid)) throw error
    lockDiagnostic(diagnostics, input, 'HS3001', { reason: error.reason }, error.needle)
    return { diagnostics: diagnostics.items }
  }
}

/** Shared project ingestion: deterministic first-occurrence identity ownership. */
export function readLocks(
  inputs: readonly LockInput[],
  diagnostics: CompileDiagnostics,
): Map<string, ParsedLock> {
  const result = new Map<string, ParsedLock>()
  const ids = new Set<string>()
  for (const input of [...inputs].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    const parsed = parse(input.text, input.path)
    for (const d of parsed.diagnostics) diagnostics.add(d)
    if (!parsed.lock) continue
    const occurrences = new Map<string, number>()
    const keep = (e: LockEntry): boolean => {
      const occurrence = occurrences.get(e.id) ?? 0
      occurrences.set(e.id, occurrence + 1)
      if (ids.has(e.id)) {
        const needle = JSON.stringify(e.id)
        const offset =
          [...input.text.matchAll(new RegExp(`"id"\\s*:\\s*${needle}`, 'g'))][occurrence]?.index ??
          0
        lockDiagnostic(diagnostics, input, 'HS3003', { id: e.id }, needle, offset)
        return false
      }
      ids.add(e.id)
      return true
    }
    for (const [label, entries] of Object.entries(parsed.lock.labels))
      parsed.lock.labels[label] = entries.filter(keep)
    parsed.lock.tombstones = parsed.lock.tombstones.filter(keep)
    result.set(input.path, { input, lock: parsed.lock })
  }
  return result
}
