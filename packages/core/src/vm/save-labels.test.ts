import {
  type CompileInput,
  compile,
  type LabelRename,
  type LockFile,
  renameLabel,
} from '@hoshigraph/script'
import { testEnvironment } from '@hoshigraph/script/testing'
import { expect, it } from 'vitest'
import { options, stubs } from './test-support'
import { Vm } from './vm'

type LockInput = NonNullable<CompileInput['locks']>[number]

function build(text: string, locks?: LockInput[]) {
  const result = compile({ files: [{ path: 'test.hoshi', text }], env: testEnvironment(), locks })
  if (!result.program) throw Error(JSON.stringify(result.diagnostics))
  return {
    program: result.program,
    locks: result.locks.filter((l): l is LockInput => l.text !== null),
  }
}
function renamed(locks: LockInput[], renames: LabelRename[]): LockInput[] {
  return locks.map((lock) => ({
    ...lock,
    text: JSON.stringify({ ...JSON.parse(lock.text), labelRenames: renames }),
  }))
}
it.each(['direct', 'chain', 'local', 'missing'] as const)(
  'uses label rename records from the old lock to resolve saved positions for %s',
  (mode) => {
    const local = mode === 'local'
    const original = build(local ? '# old\n@end\n## x\n旧台词\n@end' : '# old\n旧台词\n@end')
    const records =
      mode === 'missing'
        ? []
        : mode === 'chain'
          ? [
              { from: 'old', to: 'middle' },
              { from: 'middle', to: 'new' },
            ]
          : [{ from: 'old', to: 'new' }]
    const changed = build(
      local ? '# new\n@end\n## x\n旧台词\n@end' : '# new\n旧台词\n@end',
      renamed(original.locks, records),
    )
    const plugin = stubs()
    const vm = Vm.start(
      options(original.program, plugin.commands, { entry: local ? 'old.x' : 'old' }),
    )
    const save = JSON.parse(JSON.stringify(vm.save()))
    const result = Vm.load(
      options(changed.program, plugin.commands, { entry: local ? 'new.x' : 'new' }),
      save,
    )
    if (mode === 'missing') {
      expect(result.kind).toBe('changed')
      expect(result.report.issues).toMatchObject([{ reason: 'label', label: 'old' }])
      expect(result).not.toHaveProperty('restart')
    } else {
      expect(result.kind).toBe('resumed')
      if (result.kind !== 'resumed') throw Error('resumed')
      expect(result.vm.state.fibers[0]?.frames[0]?.label).toBe(local ? 'new.x' : 'new')
      expect(result.vm.state.fibers[0]?.frames[0]?.path).toEqual(
        save.state.fibers[0].frames[0].path,
      )
      expect(changed.program.renames).toEqual(records)
      expect(save.state.fibers[0].frames[0].label).toBe(local ? 'old.x' : 'old')
    }
  },
)
it('requires new label parameters to be own properties of locals before allowing restart', () => {
  const original = build('# start\n台词\n@end')
  const changed = build('# start(constructor)\n台词\n@end', original.locks)
  const plugin = stubs()
  const result = Vm.load(
    options(changed.program, plugin.commands),
    JSON.parse(JSON.stringify(Vm.start(options(original.program, plugin.commands)).save())),
  )
  expect(result.kind).toBe('changed')
  expect(result.report.issues).toMatchObject([{ reason: 'params', depth: null, node: null }])
  expect(result).not.toHaveProperty('restart')
})
it('keeps only label parameters on restart, discards loop variables and as results and preserves lower frames', () => {
  const text =
    '@state\n    xs = [1]\n# start\n@call sub("参数")\n@end\n# sub(p)\n开头\n@play code_lock digits=4 answer="0614" as answer\n@for i in xs\n    循环中的台词'
  const original = build(text)
  const changed = build(text.replace('    循环中的台词', '    hina: 循环中的台词'), original.locks)
  const plugin = stubs(),
    vm = Vm.start(options(original.program, plugin.commands))
  vm.input({ kind: 'action', name: 'advance' })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.state.fibers[0]?.frames[1]?.locals).toEqual({ p: '参数', answer: null, i: 1 })
  const save = JSON.parse(JSON.stringify(vm.save()))
  const result = Vm.load(options(changed.program, plugin.commands), save)
  expect(result.report.issues).toMatchObject([{ reason: 'sig', frame: 1, depth: 1 }])
  if (result.kind !== 'changed' || !result.restart) throw Error('restart')
  const restarted = result.restart()
  expect(restarted.diagnostic).toBeUndefined()
  expect(restarted.state.fibers[0]?.frames[0]).toEqual(save.state.fibers[0].frames[0])
  expect(restarted.state.fibers[0]?.frames[1]?.locals).toEqual({ p: '参数' })
  expect(restarted.state.fibers[0]?.frames[1]?.path[0]?.node).toBe(
    changed.program.labels.sub?.body[0]?.id,
  )
})
it('prefers existing labels and the first rename record, follows parent renames for locals, honors explicit local renames and handles cycles', () => {
  const records = [
    { from: 'a', to: 'b' },
    { from: 'a', to: 'c' },
    { from: 'b', to: 'd' },
    { from: 'x', to: 'y' },
    { from: 'y', to: 'x' },
  ]
  const exists = (name: string) => ['d', 'd.local', 'c'].includes(name)
  expect(renameLabel('a', exists, records)).toBe('d')
  expect(renameLabel('a.local', exists, records)).toBe('d.local')
  expect(renameLabel('a', (n) => n === 'a', records)).toBe('a')
  expect(renameLabel('a.local', (n) => n === 'a' || n === 'd.local', records)).toBe('a.local')
  expect(renameLabel('a.local', exists, [{ from: 'a.local', to: 'c' }, ...records])).toBe('c')
  expect(renameLabel('x', exists, records)).toBe('x')
  expect(renameLabel('unknown', exists, records)).toBe('unknown')
})
it('merges rename records from all locks in collection order, removes duplicates and returns an empty list without locks', () => {
  const lock = (records: LabelRename[]): LockFile => ({
    version: 1,
    labels: {},
    tombstones: [],
    labelRenames: records,
  })
  const records = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
  ]
  const result = build('# start\n@end', [
    { path: 'a.hoshi.lock', text: JSON.stringify(lock([records[0] as LabelRename])) },
    {
      path: 'b.hoshi.lock',
      text: JSON.stringify(lock([records[0] as LabelRename, records[1] as LabelRename])),
    },
  ])
  expect(result.program.renames).toEqual(records)
  expect(build('# start\n@end').program.renames).toEqual([])
})
