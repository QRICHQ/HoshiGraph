import { expect, it, vi } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { applyLocks, compiledLocks, firstNode, lockEntries } from '../test-support'
import { serialize } from './format'
import { idPattern } from './id'
import { renameLabel } from './migrate'
import { resolveAmbiguity } from './resolve'
import type { LockFile, LockInput } from './types'

it('改名表按数组身份复用，已存在标签不读取改名记录', () => {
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

it('首次生成四种实体共享合法唯一 ID，先节点再首分支', () => {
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
it('第 2 步：在上方插入语句保留所有已有 ID', () => {
  const { initial, result } = edit(
    '# start\n你好世界\n明天见面\n@end',
    '# start\n新来的话\n你好世界\n明天见面\n@end',
  )
  expect(result.program?.labels.start?.body.slice(1).map((n) => n.id)).toEqual(
    initial.program?.labels.start?.body.map((n) => n.id),
  )
  expect(result.ids?.changes.map((c) => c.type)).toEqual(['added'])
})
it('第 3 步：文字编辑保留 ID，哈希变化而执行签名不变', () => {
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
it('错字和超过 24 码点的全文编辑使用完整旧文本匹配', () => {
  const original = `${'🌟'.repeat(28)}今天我们准备去森林探险`
  const { initial, result, next } = edit(
    `# start\n${original}`,
    `# start\n${original.replace('森林', '森木')}`,
  )
  expect(identity(result)).toBe(identity(initial))
  expect(lockEntries(next)[0]?.text).toHaveLength(original.length)
  expect(Object.keys(lockEntries(next)[0] ?? {})).not.toContain('excerpt')
})
it('重写低于阈值产生新 ID 和墓碑', () => {
  const { initial, result, next } = edit('# start\nabcdefghij', '# start\n完全不同的另一句台词')
  expect(identity(result)).not.toBe(identity(initial))
  expect(model(next).tombstones[0]?.id).toBe(identity(initial))
})
it('模糊最佳候选并列时不配对', () => {
  const { initial, result, next } = edit('# start\nabcdeX\nabcdeY', '# start\nabcdeZ')
  expect(initial.program?.labels.start?.body.map((n) => n.id)).not.toContain(identity(result))
  expect(model(next).tombstones).toHaveLength(2)
})
it('说话人修改在锚点间保留身份，但签名改变', () => {
  const { initial, result } = edit(
    '# start\n@vn.say "今天我们一起出发" speaker=hina',
    '# start\n今天我们一起出发',
  )
  expect(identity(result)).toBe(identity(initial))
  expect(result.ids?.changes).toMatchObject([
    { type: 'changed', textChanged: false, sigChanged: true },
  ])
})
it('非文本实体改变仅产生新身份', () => {
  const { initial, result, next } = edit('# start\n@wait 1s', '# start\n@wait 2s')
  expect(identity(result)).not.toBe(identity(initial))
  expect(model(next).tombstones[0]?.id).toBe(identity(initial))
})
it('第 4 步找回同段交叉移动的原 ID', () => {
  const { initial, result } = edit(
    '# start\n太阳升起来了\n今晚下雪了吗',
    '# start\n今晚下雪了吗\n太阳升起来了',
  )
  expect(result.program?.labels.start?.body.map((n) => n.id)).toEqual(
    initial.program?.labels.start?.body.map((n) => n.id).reverse(),
  )
  expect(result.ids?.changes.some((c) => c.type === 'moved')).toBe(true)
})
it('台词跨标签和文件移动保留 ID', () => {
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
it('重复台词移动记录候选和警告，下一次编译仍然提示且锁不变', () => {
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
it('resolve 选择候选复活墓碑、退役新 ID，并移除其他条目的同候选', () => {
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
it('resolve 确认新行只清候选；无效候选无输出', () => {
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
it('第 5 步：删除后重新加入会复活唯一墓碑', () => {
  const { initial, next } = edit('# start\n熟悉的那句话', '# start\n')
  const result = compiledLocks('# start\n熟悉的那句话', next)
  expect(identity(result)).toBe(identity(initial))
  expect(result.ids?.changes).toMatchObject([{ type: 'revived' }])
  expect(model(applyLocks(next, result.locks)).tombstones).toEqual([])
})
it('唯一墓碑对应两个同键新行时不复活', () => {
  const { initial, next } = edit('# start\n熟悉的那句话', '# start\n')
  const result = compiledLocks('# start\n熟悉的那句话\n熟悉的那句话', next)
  const ids = result.program?.labels.start?.body.map((n) => n.id)
  expect(ids).not.toContain(identity(initial))
  expect(result.ids?.changes.map((c) => c.type)).toEqual(['added', 'added'])
})
it.each(['# start\n熟悉的那句话\n熟悉的那句话', '# start\n熟悉的那句话\n# other\n熟悉的那句话'])(
  '同键新实体不唯一时不抢先复活单个墓碑：%s',
  (source) => {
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
it('多个同键墓碑不复活；非文本删除后重加也不复活', () => {
  const { next, initial } = edit('# start\n重复话\n重复话', '# start')
  const result = compiledLocks('# start\n重复话', next)
  expect(initial.program?.labels.start?.body.map((n) => n.id)).not.toContain(identity(result))
  expect(result.ids?.changes).toMatchObject([{ type: 'added' }])
  const removed = edit('# start\n@end', '# start')
  const readded = compiledLocks('# start\n@end', removed.next)
  expect(identity(readded)).not.toBe(identity(removed.initial))
})
it('标签显式改名同时改局部标签，局部显式记录覆盖隐式规则', () => {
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
it('无改名记录不猜测标签，只提示名字区间并保存非文本墓碑', () => {
  const { result, next, initial } = edit('# start\n@wait 1s', '#   renamed\n@wait 1s')
  expect(identity(result, 0, 'renamed')).not.toBe(identity(initial))
  expect(model(next).tombstones[0]?.label).toBe('start')
  expect(result.diagnostics).toMatchObject([
    { code: 'HS3102', severity: 'info', range: { start: 4, end: 11 } },
  ])
})
it('有记录的标签改名与文件改名不报告移动', () => {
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
it('文件改名读取孤儿锁后保留 ID 并删除孤儿锁；标签单独搬家亦保留', () => {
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
it('文件与标签改名时的文字编辑只报告 changed', () => {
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
it('带 once 的选项文字编辑保持自身 ID 和签名', () => {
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
it.each([undefined, '0.3.0'])('墓碑保存旧前驱链，removedIn 按传入版本省略或保存：%s', (version) => {
  const { initial, next } = edit('# start\n第一句话\n第二句话\n第三句话', '# start', version)
  const dead = model(next).tombstones
  expect(dead.map((t) => t.prev)).toEqual([null, identity(initial, 0), identity(initial, 1)])
  for (const t of dead) {
    expect(t.removedIn).toBe(version)
    expect(Object.hasOwn(t, 'removedIn')).toBe(version !== undefined)
  }
})
it('旧锁相同标签以当前文件为准，其他文件的条目只参加移动', () => {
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
it('墓碑跟随当前标签文件，已删除孤儿段落的墓碑丢弃', () => {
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
it('五千条实体中一成台词编辑的迁移不发生平方级匹配膨胀', () => {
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
it('动态文字和文内标记哈希保留，纯文本折叠空白并保留完整插值占位符', () => {
  const result = compiledLocks('# start\n@title "  abc {b}def{/b} {$1}  "\n@title $(2)')
  const entries = lockEntries(applyLocks([], result.locks))
  expect(entries.map((e) => e.text)).toEqual(['abc def {…}', '{…}'])
  expect(entries.every((e) => e.textHash?.length === 16)).toBe(true)
  if (!result.program) throw new Error('fixture')
  expect(firstNode(result.program).sig).toBe(result.program.labels.start?.body[1]?.sig)
})
