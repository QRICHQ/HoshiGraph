import { expect, it, vi } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { applyLocks, compiledLocks, firstNode, lockEntries } from '../test-support'
import { serialize } from './format'
import { idPattern } from './id'
import { renameLabel } from './migrate'
import { resolveAmbiguity } from './resolve'
import type { LockFile, LockInput } from './types'

it('reuses the rename table by array identity and skips rename records for existing labels', () => {
  const renames = [{ from: 'old', to: 'new' }]
  const iterate = vi.spyOn(renames, Symbol.iterator)
  const exists = (name: string) => name === 'new'
  expect(renameLabel('new', exists, renames)).toBe('new')
  expect(iterate).not.toHaveBeenCalled()
  for (let i = 0; i < 100; i++) expect(renameLabel('old', exists, renames)).toBe('new')
  expect(iterate).toHaveBeenCalledTimes(1)
  expect(renameLabel('old', (name) => name === 'other', [{ from: 'old', to: 'other' }])).toBe(
    'other',
  )
})

function edit(
  before: string,
  after: string,
  gameVersion?: string,
): {
  initial: ReturnType<typeof compiledLocks>
  result: ReturnType<typeof compiledLocks>
  locks: LockInput[]
  next: LockInput[]
} {
  const initial = compiledLocks(before)
  const locks = applyLocks([], initial.locks)
  const result = compiledLocks(after, locks, gameVersion)
  const next = applyLocks(locks, result.locks)
  const again = compiledLocks(after, next, gameVersion)
  expect(again.locks).toEqual([])
  expect(again.program).toEqual(result.program)
  expect(again.ids?.changes).toEqual([])
  return { initial, result, locks, next }
}
function model(locks: LockInput[]): LockFile {
  return JSON.parse(locks[0]?.text ?? '') as LockFile
}
function identity(
  result: ReturnType<typeof compiledLocks>,
  index = 0,
  label = 'start',
): string | undefined {
  return result.program?.labels[label]?.body[index]?.id
}

it('assigns valid unique IDs across all four entity kinds, visiting the node before its first branch', () => {
  const result = compiledLocks(
    '# start\n@if true\n    @choice\n        - 选择这里 [once]\n            @end\n        @on timeout [once]\n            @end',
  )
  const entries = lockEntries(applyLocks([], result.locks))
  expect(new Set(entries.map((e) => e.kind))).toEqual(
    new Set(['node', 'item', 'branch', 'handler']),
  )
  expect(entries.map((e) => e.kind).slice(0, 2)).toEqual(['node', 'branch'])
  expect(entries.every((e) => idPattern.test(e.id))).toBe(true)
  expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length)
})
it('preserves all existing IDs when step 2 inserts a statement above them', () => {
  const { initial, result } = edit(
    '# start\n你好世界\n明天见面\n@end',
    '# start\n新来的话\n你好世界\n明天见面\n@end',
  )
  expect(result.program?.labels.start?.body.slice(1).map((n) => n.id)).toEqual(
    initial.program?.labels.start?.body.map((n) => n.id),
  )
  expect(result.ids?.changes.map((c) => c.type)).toEqual(['added'])
})
it('preserves the ID and execution signature but changes the hash after a text edit in step 3', () => {
  const { initial, result, locks, next } = edit(
    '# start\n我们今天一起去学校',
    '# start\n我们明天一起去学校',
  )
  expect(identity(result)).toBe(identity(initial))
  expect(lockEntries(next)[0]?.textHash).not.toBe(lockEntries(locks)[0]?.textHash)
  expect(lockEntries(next)[0]?.sig).toBe(lockEntries(locks)[0]?.sig)
  expect(result.ids?.changes).toMatchObject([
    { type: 'changed', textChanged: true, sigChanged: false },
  ])
})
it('matches typos and full-text edits beyond 24 code points using the entire old text', () => {
  const original = `${'🌟'.repeat(28)}今天我们准备去森林探险`
  const { initial, result, next } = edit(
    `# start\n${original}`,
    `# start\n${original.replace('森林', '森木')}`,
  )
  expect(identity(result)).toBe(identity(initial))
  expect(lockEntries(next)[0]?.text).toHaveLength(original.length)
  expect(Object.keys(lockEntries(next)[0] ?? {})).not.toContain('excerpt')
})
it('creates a new ID and a tombstone for a rewrite below the similarity threshold', () => {
  const { initial, result, next } = edit('# start\nabcdefghij', '# start\n完全不同的另一句台词')
  expect(identity(result)).not.toBe(identity(initial))
  expect(model(next).tombstones[0]?.id).toBe(identity(initial))
})
it('leaves tied best fuzzy matches unpaired', () => {
  const { initial, result, next } = edit('# start\nabcdeX\nabcdeY', '# start\nabcdeZ')
  expect(initial.program?.labels.start?.body.map((n) => n.id)).not.toContain(identity(result))
  expect(model(next).tombstones).toHaveLength(2)
})
it('preserves identity between anchors and changes the signature after a speaker edit', () => {
  const { initial, result } = edit(
    '# start\n@vn.say "今天我们一起出发" speaker=hina',
    '# start\n今天我们一起出发',
  )
  expect(identity(result)).toBe(identity(initial))
  expect(result.ids?.changes).toMatchObject([
    { type: 'changed', textChanged: false, sigChanged: true },
  ])
})
it('assigns only a new identity when a non-text entity changes', () => {
  const { initial, result, next } = edit('# start\n@wait 1s', '# start\n@wait 2s')
  expect(identity(result)).not.toBe(identity(initial))
  expect(model(next).tombstones[0]?.id).toBe(identity(initial))
})
it('recovers original IDs for crossing moves within the same label in step 4', () => {
  const { initial, result } = edit(
    '# start\n太阳升起来了\n今晚下雪了吗',
    '# start\n今晚下雪了吗\n太阳升起来了',
  )
  expect(result.program?.labels.start?.body.map((n) => n.id)).toEqual(
    initial.program?.labels.start?.body.map((n) => n.id).reverse(),
  )
  expect(result.ids?.changes.some((c) => c.type === 'moved')).toBe(true)
})
it('preserves dialogue IDs across label and file moves', () => {
  const files = [
    { path: 'a.hoshi', text: '# a\n太阳升起来了' },
    { path: 'b.hoshi', text: '# b\n' },
  ]
  const first = compile({ files, env: testEnvironment() })
  const locks = applyLocks([], first.locks)
  const moved = [
    { path: 'a.hoshi', text: '# a\n' },
    { path: 'b.hoshi', text: '# b\n太阳升起来了' },
  ]
  const result = compile({ files: moved, locks, env: testEnvironment() })
  expect(result.program?.labels.b?.body[0]?.id).toBe(first.program?.labels.a?.body[0]?.id)
  expect(result.ids?.changes).toMatchObject([{ type: 'moved', label: 'b', file: 'b.hoshi' }])
  expect(
    compile({ files: moved, locks: applyLocks(locks, result.locks), env: testEnvironment() }).locks,
  ).toEqual([])
})
function ambiguous(): {
  result: ReturnType<typeof compiledLocks>
  next: LockInput[]
  before: LockInput[]
} {
  const { result, next, locks } = edit(
    '# start\n相同的台词\n相同的台词\n# other',
    '# start\n# other\n相同的台词\n相同的台词',
  )
  return { result, next, before: locks }
}
it('records candidates and warns for moved duplicate dialogue and repeats the warning on recompile without changing the lock', () => {
  const { result, next, before } = ambiguous()
  const choices = lockEntries(before)
    .map((e) => e.id)
    .sort()
  expect(lockEntries(next).map((e) => e.candidates)).toEqual([choices, choices])
  expect(result.ids?.ambiguities).toHaveLength(2)
  expect(result.diagnostics.filter((d) => d.code === 'HS3101')).toHaveLength(2)
  const again = compiledLocks('# start\n# other\n相同的台词\n相同的台词', next)
  expect(again.ids?.ambiguities).toEqual(result.ids?.ambiguities)
  expect(again.diagnostics.filter((d) => d.code === 'HS3101')).toHaveLength(2)
})
it('revives the selected tombstone on resolve, retires the new ID and removes that candidate from other entries', () => {
  const { next } = ambiguous()
  const [entry, second] = lockEntries(next)
  const candidate = entry?.candidates?.[0]
  if (!entry || !candidate || !second) throw new Error('fixture')
  const result = resolveAmbiguity(next, { id: entry.id, candidate })
  expect(result.diagnostics).toEqual([])
  const resolved = applyLocks(next, result.locks)
  expect(lockEntries(resolved)[0]?.id).toBe(candidate)
  expect(lockEntries(resolved)[0]?.candidates).toBeUndefined()
  expect(lockEntries(resolved)[1]?.candidates).not.toContain(candidate)
  expect(model(resolved).tombstones.find((t) => t.id === entry.id)).toMatchObject({
    label: 'other',
    prev: null,
  })
  expect(model(resolved).tombstones.some((t) => t.id === candidate)).toBe(false)
  expect(compiledLocks('# start\n# other\n相同的台词\n相同的台词', resolved).locks).toEqual([])
})
it('clears only candidates when resolve confirms a new line and produces no output for an invalid candidate', () => {
  const { next } = ambiguous()
  const entry = lockEntries(next)[1]
  if (!entry) throw new Error('fixture')
  const confirmed = resolveAmbiguity(next, { id: entry.id, candidate: null })
  const resolved = applyLocks(next, confirmed.locks)
  expect(lockEntries(resolved)[1]).toEqual({ ...entry, candidates: undefined })
  expect(model(resolved).tombstones).toEqual(model(next).tombstones)
  for (const choice of [
    { id: entry.id, candidate: 'zzzzzzzz' },
    { id: 'zzzzzzzz', candidate: null },
  ]) {
    const invalid = resolveAmbiguity(next, choice)
    expect(invalid.locks).toEqual([])
    expect(invalid.diagnostics).toMatchObject([{ code: 'HS3103', severity: 'error' }])
  }
})
it('revives a unique tombstone when a deleted line returns in step 5', () => {
  const { initial, next } = edit('# start\n熟悉的那句话', '# start\n')
  const result = compiledLocks('# start\n熟悉的那句话', next)
  expect(identity(result)).toBe(identity(initial))
  expect(result.ids?.changes).toMatchObject([{ type: 'revived' }])
  expect(model(applyLocks(next, result.locks)).tombstones).toEqual([])
})
it('leaves a unique tombstone inactive when two new lines share its key', () => {
  const { initial, next } = edit('# start\n熟悉的那句话', '# start\n')
  const result = compiledLocks('# start\n熟悉的那句话\n熟悉的那句话', next)
  const ids = result.program?.labels.start?.body.map((n) => n.id)
  expect(ids).not.toContain(identity(initial))
  expect(result.ids?.changes.map((c) => c.type)).toEqual(['added', 'added'])
})
it.each([
  ['one label', '# start\n熟悉的那句话\n熟悉的那句话'],
  ['two labels', '# start\n熟悉的那句话\n# other\n熟悉的那句话'],
])(
  'leaves a single tombstone inactive for multiple new entities with the same key in %s',
  (_name, source) => {
    const { initial, next } = edit('# start\n熟悉的那句话', '# start')
    const result = compiledLocks(source, next)
    const updated = applyLocks(next, result.locks)
    const entries = lockEntries(updated)
    expect(entries).toHaveLength(2)
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(2)
    expect(entries.map((entry) => entry.id)).not.toContain(identity(initial))
    expect(result.ids?.changes.map((change) => change.type)).toEqual(['added', 'added'])
    expect(result.ids?.ambiguities).toEqual([])
    expect(model(updated).tombstones).toEqual(model(next).tombstones)
    const again = compiledLocks(source, updated)
    expect(again.locks).toEqual([])
    expect(again.program).toEqual(result.program)
  },
)
it('leaves multiple same-key tombstones inactive and gives reinserted non-text entities new IDs', () => {
  const { next, initial } = edit('# start\n重复话\n重复话', '# start')
  const result = compiledLocks('# start\n重复话', next)
  expect(initial.program?.labels.start?.body.map((n) => n.id)).not.toContain(identity(result))
  expect(result.ids?.changes).toMatchObject([{ type: 'added' }])
  const removed = edit('# start\n@end', '# start')
  const readded = compiledLocks('# start\n@end', removed.next)
  expect(identity(readded)).not.toBe(identity(removed.initial))
})
it('renames local labels with an explicitly renamed parent and gives explicit local renames precedence', () => {
  const before = compiledLocks('# start\n@wait 1s\n## local\n@end')
  const locks = applyLocks([], before.locks)
  const old = model(locks)
  old.labelRenames.push(
    { from: 'start', to: 'renamed' },
    { from: 'start.local', to: 'renamed.special' },
  )
  const input = [{ path: 'test.hoshi.lock', text: serialize(old) }]
  const result = compiledLocks('# renamed\n@wait 1s\n## special\n@end', input)
  expect(identity(result, 0, 'renamed')).toBe(identity(before))
  expect(identity(result, 0, 'renamed.special')).toBe(identity(before, 0, 'start.local'))
  expect(result.diagnostics).toEqual([])
  expect(result.ids?.changes).toEqual([])
  old.labelRenames.pop()
  const implicit = compiledLocks('# renamed\n@wait 1s\n## local\n@end', [
    { path: 'test.hoshi.lock', text: serialize(old) },
  ])
  expect(identity(implicit, 0, 'renamed.local')).toBe(identity(before, 0, 'start.local'))
  expect(implicit.ids?.changes).toEqual([])
})
it('reports only the name range and saves non-text tombstones without guessing unrecorded label renames', () => {
  const { result, next, initial } = edit('# start\n@wait 1s', '#   renamed\n@wait 1s')
  expect(identity(result, 0, 'renamed')).not.toBe(identity(initial))
  expect(model(next).tombstones[0]?.label).toBe('start')
  expect(result.diagnostics).toMatchObject([
    { code: 'HS3102', severity: 'info', range: { start: 4, end: 11 } },
  ])
})
it('omits move reports for recorded label renames and file renames', () => {
  const before = compiledLocks('# start\n第一句台词\n@wait 1s')
  const old = model(applyLocks([], before.locks))
  old.labelRenames.push({ from: 'start', to: 'renamed' })
  const renamed = compiledLocks('# renamed\n第一句台词\n@wait 1s', [
    { path: 'test.hoshi.lock', text: serialize(old) },
  ])
  expect(renamed.ids?.changes).toEqual([])
  const files = [{ path: 'a.hoshi', text: '# a\n第一句台词' }]
  const first = compile({ files, env: testEnvironment() })
  const moved = compile({
    files: [{ path: 'b.hoshi', text: '# a\n第一句台词' }],
    env: testEnvironment(),
    locks: applyLocks([], first.locks),
  })
  expect(moved.ids?.changes).toEqual([])
})
it('preserves IDs after a file rename by reading and deleting the orphan lock and preserves IDs for a label moved alone', () => {
  const original = [{ path: 'a.hoshi', text: '# a\n@wait 1s\n# b\n@end' }]
  const first = compile({ files: original, env: testEnvironment() })
  const locks = applyLocks([], first.locks)
  const renamed = compile({
    files: [{ ...original[0], path: 'renamed.hoshi', text: original[0]?.text ?? '' }],
    env: testEnvironment(),
    locks,
  })
  expect(renamed.program?.labels.a?.body[0]?.id).toBe(first.program?.labels.a?.body[0]?.id)
  expect(renamed.locks).toContainEqual({ path: 'a.hoshi.lock', text: null })
  expect(renamed.ids?.changes).toEqual([])
  const moved = compile({
    files: [
      { path: 'a.hoshi', text: '# a\n@wait 1s' },
      { path: 'b.hoshi', text: '# b\n@end' },
    ],
    env: testEnvironment(),
    locks,
  })
  expect(moved.program?.labels.b?.body[0]?.id).toBe(first.program?.labels.b?.body[0]?.id)
  expect(moved.ids?.changes).toEqual([])
})
it('reports only changed for a text edit alongside file and label renames', () => {
  const before = compiledLocks('# start\n我们今天一起去学校')
  const old = model(applyLocks([], before.locks))
  old.labelRenames.push({ from: 'start', to: 'renamed' })
  const result = compile({
    files: [{ path: 'renamed.hoshi', text: '# renamed\n我们明天一起去学校' }],
    locks: [{ path: 'test.hoshi.lock', text: serialize(old) }],
    env: testEnvironment(),
  })
  expect(result.diagnostics).toEqual([])
  expect(result.ids?.changes).toEqual([
    {
      type: 'changed',
      id: identity(before),
      file: 'renamed.hoshi',
      label: 'renamed',
      textChanged: true,
      sigChanged: false,
    },
  ])
})
it('preserves the ID and signature of a once option after editing its text', () => {
  const { initial, result, locks, next } = edit(
    '# start\n@choice\n    - 我们一起去学校 [once]',
    '# start\n@choice\n    - 我们一起去公园 [once]',
  )
  expect(result.program?.labels.start?.body[0]?.items?.[0]?.id).toBe(
    initial.program?.labels.start?.body[0]?.items?.[0]?.id,
  )
  expect(lockEntries(next).find((e) => e.kind === 'item')?.sig).toBe(
    lockEntries(locks).find((e) => e.kind === 'item')?.sig,
  )
})
it.each([undefined, '0.3.0'])(
  'keeps the old predecessor chain on tombstones and includes removedIn only for a supplied version %s',
  (version) => {
    const { initial, next } = edit('# start\n第一句话\n第二句话\n第三句话', '# start', version)
    const dead = model(next).tombstones
    expect(dead.map((t) => t.prev)).toEqual([null, identity(initial, 0), identity(initial, 1)])
    for (const t of dead) {
      expect(t.removedIn).toBe(version)
      expect(Object.hasOwn(t, 'removedIn')).toBe(version !== undefined)
    }
  },
)
it('prefers the current file for matching labels in old locks and considers entries from other files only for moves', () => {
  const current = compiledLocks('# start\n锚点台词')
  const primary = applyLocks([], current.locks)
  const other = compiledLocks('# start\n另一条台词')
  const secondary = applyLocks([], other.locks).map((l) => ({ ...l, path: 'old.hoshi.lock' }))
  const result = compiledLocks('# start\n锚点台词\n另一条台词', [...secondary, ...primary])
  expect(identity(result, 0)).toBe(identity(current))
  expect(identity(result, 1)).toBe(identity(other))
  expect(result.diagnostics.some((d) => d.code === 'HS3004')).toBe(true)
  expect(result.locks).toContainEqual({ path: 'old.hoshi.lock', text: null })
})
it('keeps tombstones with the current label file and discards tombstones for deleted orphan labels', () => {
  const initial = compiledLocks('# start\n第一句话\n第二句话')
  const locks = applyLocks([], initial.locks)
  const deleted = compiledLocks('# start\n第一句话', locks)
  const old = applyLocks(locks, deleted.locks)
  const moved = compile({
    files: [{ path: 'new.hoshi', text: '# start\n第一句话' }],
    locks: old,
    env: testEnvironment(),
  })
  expect(model(applyLocks(old, moved.locks)).tombstones).toHaveLength(1)
  const gone = compile({ files: [], locks: old, env: testEnvironment() })
  expect(gone.locks).toEqual([{ path: 'test.hoshi.lock', text: null }])
})
it('avoids quadratic matching when editing a tenth of the dialogue among 5000 entities', () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `编号${i}：今天我们一起出发寻找星星`)
  const old = compiledLocks(`# start\n${lines.join('\n')}`)
  const locks = applyLocks([], old.locks)
  const start = performance.now()
  const result = compiledLocks(
    `# start\n${lines.map((line, i) => (i % 10 ? line : line.replace('今天', '明天'))).join('\n')}`,
    locks,
  )
  expect(result.program?.labels.start?.body.map((n) => n.id)).toEqual(
    old.program?.labels.start?.body.map((n) => n.id),
  )
  expect(performance.now() - start).toBeLessThan(3000)
})
it('preserves dynamic text and inline markup hashes and folds plain-text whitespace while keeping full interpolation placeholders', () => {
  const result = compiledLocks('# start\n@title "  abc {b}def{/b} {$1}  "\n@title $(2)')
  const entries = lockEntries(applyLocks([], result.locks))
  expect(entries.map((e) => e.text)).toEqual(['abc def {…}', '{…}'])
  expect(entries.every((e) => e.textHash?.length === 16)).toBe(true)
  if (!result.program) throw new Error('fixture')
  expect(firstNode(result.program).sig).toBe(result.program.labels.start?.body[1]?.sig)
})
