import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { applyLocks, compiledLocks, lockEntries } from '../test-support'
import { emptyLock, parse, serialize } from './format'
import { merge } from './merge'
import type { LockFile } from './types'

const small: LockFile = {
  version: 1,
  labels: { start: [{ id: 'abcdefgh', kind: 'node', op: 'core.end', sig: '0123456789abcdef' }] },
  tombstones: [],
  labelRenames: [],
}
it('round-trips locks with fixed key order, indentation and file ending', () => {
  const golden =
    '{\n  "version": 1,\n  "labels": {\n    "start": [\n      {"id":"abcdefgh","kind":"node","op":"core.end","sig":"0123456789abcdef"}\n    ]\n  },\n  "tombstones": [],\n  "labelRenames": []\n}\n'
  expect(serialize(small)).toBe(golden)
  expect(parse(golden).lock).toEqual(small)
  expect(serialize(parse(golden).lock ?? emptyLock())).toBe(golden)
  expect(serialize(emptyLock())).toBe(
    '{\n  "version": 1,\n  "labels": {},\n  "tombstones": [],\n  "labelRenames": []\n}\n',
  )
})
it.each([
  ['json', '{ broken'],
  ['shape', '{"version":1,"labels":[]}'],
  ['id', serialize(small).replace('abcdefgh', '12345678')],
  ['version', serialize(small).replace('"version": 1', '"version": 2')],
])('blocks program and lock output for HS3001 variant %s', (reason, text) => {
  const result = compile({
    files: [{ path: 'a.hoshi', text: '# start\n@end' }],
    env: testEnvironment(),
    locks: [{ path: 'a.hoshi.lock', text }],
  })
  expect(result.program).toBeUndefined()
  expect(result.ids).toBeUndefined()
  expect(result.locks).toEqual([])
  const diagnostic = result.diagnostics[0]
  expect(diagnostic).toMatchObject({ code: 'HS3001', severity: 'error', file: 'a.hoshi.lock' })
  expect(diagnostic?.message.toLowerCase()).toContain(reason === 'id' ? 'id format' : reason)
  expect(diagnostic?.range.end).toBeGreaterThan(diagnostic?.range.start ?? -1)
  expect(text.slice(diagnostic?.range.start, diagnostic?.range.end)).toContain(
    reason === 'id' ? '12345678' : reason === 'version' ? '"version"' : '',
  )
})
it.each([false, true])(
  'includes shared context when splitting conflicts and ignores the diff3 base with diff3=%s',
  (diff3) => {
    const a = serialize(small)
    const b = a.replace('abcdefgh', 'bcdefghj')
    const text = `<<<<<<< ours\n${a}${diff3 ? '||||||| base\nnot JSON and ignored\n' : ''}=======\n${b}>>>>>>> theirs\n`
    const result = parse(text, 'a.lock')
    expect(result.diagnostics).toMatchObject([
      { code: 'HS3002', severity: 'warning', file: 'a.lock' },
    ])
    expect(result.lock?.labels.start?.map((e) => e.id)).toEqual(['abcdefgh', 'bcdefghj'])
    const common = a
      .replace('      {', '<<<<<<< ours\n      {')
      .replace('\n    ]', `\n=======\n${b.split('\n')[4]}\n>>>>>>> theirs\n    ]`)
    expect(parse(common).lock?.labels.start).toHaveLength(2)
  },
)
it('reports errors for a corrupt conflict side or incomplete conflict markers', () => {
  for (const text of [
    `<<<<<<< ours\n${serialize(small)}=======\nbroken\n>>>>>>> theirs`,
    `<<<<<<< ours\n${serialize(small)}`,
    '=======',
  ])
    expect(parse(text).diagnostics[0]?.code).toBe('HS3001')
})
it('anchors merges on shared IDs, prefers ours and takes the union of tombstones and renames', () => {
  const entry = small.labels.start?.[0]
  if (!entry) throw new Error('fixture')
  const a: LockFile = {
    ...small,
    labels: { start: [{ ...entry, id: 'bcdefghj' }, entry] },
    labelRenames: [{ from: 'a', to: 'b' }],
  }
  const b: LockFile = {
    ...small,
    labels: {
      start: [
        { ...entry, id: 'cdefghjk' },
        { ...entry, op: 'core.wait' },
      ],
    },
    labelRenames: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ],
  }
  expect(merge(a, b).labels.start).toEqual([a.labels.start?.[0], b.labels.start?.[0], entry])
  expect(merge(a, b).labelRenames).toHaveLength(2)
})
it('preserves every ID that still matches the source after both branches add a line', () => {
  const base = compiledLocks('# start\n开头的原句\n最后的原句')
  const locks = applyLocks([], base.locks)
  const ours = applyLocks(
    locks,
    compiledLocks('# start\n开头的原句\n太阳升起了\n最后的原句', locks).locks,
  )
  const theirs = applyLocks(
    locks,
    compiledLocks('# start\n开头的原句\n月亮落下了\n最后的原句', locks).locks,
  )
  const conflict = [
    {
      path: 'test.hoshi.lock',
      text: `<<<<<<< ours\n${ours[0]?.text}=======\n${theirs[0]?.text}>>>>>>> theirs\n`,
    },
  ]
  const result = compiledLocks('# start\n开头的原句\n太阳升起了\n月亮落下了\n最后的原句', conflict)
  expect(result.diagnostics.map((d) => d.code)).toContain('HS3002')
  expect(new Set(lockEntries(applyLocks(conflict, result.locks)).map((e) => e.id))).toEqual(
    new Set([...lockEntries(ours), ...lockEntries(theirs)].map((e) => e.id)),
  )
})
it('merges a line deleted on one branch and retained on the other without a duplicate ID warning', () => {
  const base = applyLocks([], compiledLocks('# start\n第一句\n要删的那句').locks)
  const ours = applyLocks(base, compiledLocks('# start\n第一句', base).locks)
  const theirs = applyLocks(base, compiledLocks('# start\n第一句\n要删的那句呀', base).locks)
  const conflict = [
    {
      path: 'test.hoshi.lock',
      text: `<<<<<<< ours\n${ours[0]?.text}=======\n${theirs[0]?.text}>>>>>>> theirs\n`,
    },
  ]
  const kept = lockEntries(theirs).find((e) => e.text === '要删的那句呀')?.id
  const result = compiledLocks('# start\n第一句\n要删的那句呀', conflict)
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS3002'])
  expect(result.program?.labels.start?.body[1]?.id).toBe(kept)
})
it('keeps the first duplicate ID and points to the line of each later entry', () => {
  const first = compiledLocks('# start\n你好世界')
  const locks = applyLocks([], first.locks)
  const lock = JSON.parse(locks[0]?.text ?? '') as LockFile
  const entry = lock.labels.start?.[0]
  if (!entry) throw new Error('fixture')
  lock.labels.start?.push(entry)
  const text = serialize(lock)
  const result = compiledLocks('# start\n你好世界', [{ path: 'test.hoshi.lock', text }])
  const diagnostic = result.diagnostics.find((d) => d.code === 'HS3003')
  expect(diagnostic?.range.start).toBeGreaterThan(text.indexOf(entry.id))
  expect(lockEntries(applyLocks(locks, result.locks))).toHaveLength(1)
})
it('omits lock output after source compilation fails and deletes empty locks', () => {
  const first = compiledLocks('# start\n你好世界')
  const result = compile({
    files: [{ path: 'test.hoshi', text: '# start\n@missing' }],
    env: testEnvironment(),
    locks: applyLocks([], first.locks),
  })
  expect(result.locks).toEqual([])
  expect(result.ids).toBeUndefined()
  expect(
    compiledLocks('', [{ path: 'test.hoshi.lock', text: serialize(emptyLock()) }]).locks,
  ).toEqual([{ path: 'test.hoshi.lock', text: null }])
})

it.each([
  { name: 'our deletion and their unchanged line', oursDeleted: true, text: '我们今天一起去学校' },
  { name: 'their deletion and our unchanged line', oursDeleted: false, text: '我们今天一起去学校' },
  { name: 'our deletion and their edit', oursDeleted: true, text: '我们明天一起去学校' },
  { name: 'their deletion and our edit', oursDeleted: false, text: '我们明天一起去学校' },
])('merges $name without a duplicate ID warning', ({ oursDeleted, text }) => {
  const original = compiledLocks('# start\n我们今天一起去学校')
  const base = applyLocks([], original.locks)
  const deleted = applyLocks(base, compiledLocks('# start', base, 'old').locks)
  const kept = applyLocks(base, compiledLocks(`# start\n${text}`, base).locks)
  const ours = oursDeleted ? deleted : kept
  const theirs = oursDeleted ? kept : deleted
  const conflict = [
    {
      path: 'test.hoshi.lock',
      text: `<<<<<<< ours\n${ours[0]?.text}=======\n${theirs[0]?.text}>>>>>>> theirs\n`,
    },
  ]
  expect(parse(conflict[0]?.text ?? '').lock?.tombstones).toEqual([])
  const originalId = lockEntries(base)[0]?.id
  for (const sourceKeepsLine of [true, false]) {
    const result = compiledLocks(sourceKeepsLine ? `# start\n${text}` : '# start', conflict, 'new')
    expect(result.diagnostics.map((d) => d.code)).toEqual(['HS3002'])
    const updated = applyLocks(conflict, result.locks)
    const lock = JSON.parse(updated[0]?.text ?? '') as LockFile
    if (sourceKeepsLine) {
      expect(lockEntries(updated).map((entry) => entry.id)).toEqual([originalId])
      expect(lock.tombstones).toEqual([])
    } else {
      expect(lockEntries(updated)).toEqual([])
      expect(lock.tombstones).toMatchObject([{ id: originalId, text, removedIn: 'new' }])
    }
  }
})
