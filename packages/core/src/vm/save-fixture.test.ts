/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { type CompileInput, compile, type IRProgram } from '@hoshigraph/script'
import { testEnvironment } from '@hoshigraph/script/testing'
import { expect, it } from 'vitest'
import { locate } from './path'
import type { SaveData } from './save'
import type { EffectRecord, PersistentState } from './state'
import { options, stubs } from './test-support'
import { Vm } from './vm'

const source = readFileSync(
  new URL(
    '../../../project/src/__fixtures__/projects/01-galgame/scripts/main.hoshi',
    import.meta.url,
  ),
  'utf8',
)
type LockInput = NonNullable<CompileInput['locks']>[number]

function build(text: string, locks?: LockInput[]) {
  const result = compile({ files: [{ path: 'test.hoshi', text }], env: testEnvironment(), locks })
  if (!result.program) throw Error(JSON.stringify(result.diagnostics))
  return {
    program: result.program,
    locks: result.locks.filter((l): l is LockInput => l.text !== null),
  }
}
function current(vm: Vm) {
  const frame = vm
    .snapshot()
    .state.fibers.find((f) => f.id === vm.state.foreground.at(-1))
    ?.frames.at(-1)
  return frame?.path.length
    ? { frame, node: locate(irOf.get(vm) as IRProgram, frame).node, act: frame.path.at(-1) }
    : undefined
}
const irOf = new WeakMap<Vm, IRProgram>()
function step(vm: Vm, timeout: boolean): void {
  const site = current(vm)
  if (site?.act?.wait?.kind === 'delay') vm.advance(10_000)
  else if (site?.node.op === 'vn.choice') {
    if (timeout && site.frame.label === 'walk_home' && site.act?.wait?.kind === 'park')
      vm.advance(6000)
    else {
      vm.input({ kind: 'choice', index: 0 })
      vm.advance(0)
    }
  } else {
    vm.input({ kind: 'action', name: 'advance' })
    vm.advance(0)
  }
  expect(vm.diagnostic).toBeUndefined()
}
function until(vm: Vm, stop: (vm: Vm) => boolean, timeout = false): void {
  for (let i = 0; i < 200 && vm.status === 'running' && !stop(vm); i++) step(vm, timeout)
  expect(stop(vm)).toBe(true)
}
function finish(vm: Vm, timeout = false): void {
  until(vm, (vm) => vm.status === 'ended', timeout)
}

it.each([false, true])(
  'loads a fresh save at every park in C1 fixture 01 and reaches the ending with timeout=%s',
  (timeout) => {
    const { program } = build(source)
    const plugin = stubs()
    const effects: EffectRecord[] = [],
      logs: unknown[] = []
    const opts = options(program, plugin.commands, {
      host: { effect: (e) => effects.push(e), log: (e) => logs.push(e) },
    })
    const vm = Vm.start(opts)
    irOf.set(vm, program)
    const points: {
      save: SaveData
      persistent: PersistentState
      read: readonly string[]
      effects: number
      logs: number
      runs: Record<string, number>
    }[] = []
    for (let i = 0; vm.status === 'running' && i < 200; i++) {
      points.push({
        save: JSON.parse(JSON.stringify(vm.save())),
        persistent: JSON.parse(JSON.stringify(vm.persistent)),
        read: vm.readIds(),
        effects: effects.length,
        logs: logs.length,
        runs: { ...plugin.runs },
      })
      step(vm, timeout)
    }
    expect(vm.status).toBe('ended')
    expect(points.length).toBeGreaterThan(20)
    for (const point of points) {
      const restoredPlugin = stubs(),
        restoredEffects: EffectRecord[] = [],
        restoredLogs: unknown[] = []
      const result = Vm.load(
        {
          ...opts,
          commands: restoredPlugin.commands,
          persistent: point.persistent,
          read: point.read,
          host: { effect: (e) => restoredEffects.push(e), log: (e) => restoredLogs.push(e) },
        },
        point.save,
      )
      expect(result.kind).toBe('resumed')
      if (result.kind !== 'resumed') throw Error(JSON.stringify(result.report))
      expect(restoredPlugin.runs).toEqual({})
      const waits = point.save.state.fibers
        .flatMap((f) => f.frames.flatMap((f) => f.path))
        .filter((a) => a.instance && ['park', 'child'].includes(a.wait?.kind ?? ''))
      expect(restoredPlugin.mounts).toHaveLength(waits.length)
      irOf.set(result.vm, program)
      finish(result.vm, timeout)
      expect(result.vm.state).toEqual(vm.state)
      expect(result.vm.persistent).toEqual(vm.persistent)
      expect(result.vm.readIds()).toEqual(vm.readIds())
      expect(restoredEffects).toEqual(effects.slice(point.effects))
      expect(restoredLogs).toEqual(logs.slice(point.logs))
      for (const [op, runs] of Object.entries(plugin.runs))
        expect((point.runs[op] ?? 0) + (restoredPlugin.runs[op] ?? 0)).toBe(runs)
    }
  },
)
it('preserves the id after a dialogue edit in C5.2 fixture 01, mounts the new text and reaches the ending', () => {
  const original = build(source)
  const text = '我们并肩走在回家的路上。'
  const changed = build(source.replace(text, '我们仍旧并肩走在回家的路上。'), original.locks)
  const oldNode = original.program.labels.walk_home?.body.find((n) => n.op === 'vn.say')
  const newNode = changed.program.labels.walk_home?.body.find((n) => n.op === 'vn.say')
  expect(newNode?.id).toBe(oldNode?.id)
  expect(newNode?.sig).toBe(oldNode?.sig)
  const plugin = stubs(),
    seen: unknown[] = []
  const vm = Vm.start(
    options(original.program, plugin.commands, { content: { ir: 'old', plugins: {} } }),
  )
  irOf.set(vm, original.program)
  until(vm, (v) => current(v)?.node.id === oldNode?.id)
  const count = { ...plugin.runs }
  plugin.commands['vn.say'] = {
    ...plugin.commands['vn.say'],
    mount: (ctx) => {
      seen.push(ctx.args.text)
    },
  }
  const result = Vm.load(
    options(changed.program, plugin.commands, {
      content: { ir: 'new', plugins: {} },
      persistent: vm.snapshot().persistent,
      read: vm.readIds(),
    }),
    JSON.parse(JSON.stringify(vm.save())),
  )
  expect(result.kind).toBe('resumed')
  expect(result.report.contentChanged).toBe(true)
  expect(plugin.runs).toEqual(count)
  expect(seen).toEqual([[{ text: '我们仍旧并肩走在回家的路上。' }]])
  if (result.kind !== 'resumed') throw Error('resumed')
  irOf.set(result.vm, changed.program)
  finish(result.vm)
})
it('reports a missing node after changing six seconds to eight in C5.2 fixture 01 and preserves lower frames on restart', () => {
  const text = `${source}\n# wrapper\n@call walk_home\n@end\n`
  const original = build(text)
  const changed = build(text.replace('@choice timeout=6s', '@choice timeout=8s'), original.locks)
  const choice = original.program.labels.walk_home?.body.find((n) => n.op === 'vn.choice')
  const newChoice = changed.program.labels.walk_home?.body.find((n) => n.op === 'vn.choice')
  const plugin = stubs()
  const vm = Vm.start(options(original.program, plugin.commands, { entry: 'wrapper' }))
  irOf.set(vm, original.program)
  until(vm, (v) => current(v)?.node.id === choice?.id)
  const save: SaveData = JSON.parse(JSON.stringify(vm.save()))
  const result = Vm.load(options(changed.program, plugin.commands), save)
  expect(newChoice?.id).not.toBe(choice?.id)
  expect(save.state.fibers[0]?.frames).toHaveLength(2)
  expect(result.kind).toBe('changed')
  expect(result.report.issues).toMatchObject([
    { reason: 'node', node: choice?.id, label: 'walk_home', depth: 0 },
  ])
  if (result.kind !== 'changed' || !result.restart) throw Error('restart')
  const restarted = result.restart()
  irOf.set(restarted, changed.program)
  expect(current(restarted)?.node.id).toBe(
    changed.program.labels.walk_home?.body.find((n) => n.op === 'vn.say')?.id,
  )
  expect(restarted.state.fibers[0]?.frames.slice(0, -1)).toEqual(
    save.state.fibers[0]?.frames.slice(0, -1),
  )
  expect(result.restart().state).toEqual(restarted.state)
  finish(restarted)
})
it('disables restart when the current label is deleted and reports the container when the current item is deleted in C5.2', () => {
  const original = build(
    '# start\n@call sub\n@end\n# sub\n@choice\n    - 第一项\n        第一项台词\n    - 第二项\n        第二项台词',
  )
  const plugin = stubs()
  const opts = options(original.program, plugin.commands)
  const vm = Vm.start(opts)
  const removed = build('# start\n@end', original.locks)
  const missing = Vm.load(
    options(removed.program, plugin.commands),
    JSON.parse(JSON.stringify(Vm.start({ ...opts, entry: 'sub' }).save())),
  )
  expect(missing.kind).toBe('changed')
  expect(missing.report.issues.some((i) => i.reason === 'label')).toBe(true)
  expect(missing).not.toHaveProperty('restart')
  vm.input({ kind: 'choice', index: 0 })
  vm.advance(0)
  const changed = build(
    '# start\n@call sub\n@end\n# sub\n@choice\n    - 第二项\n        第二项台词',
    original.locks,
  )
  const result = Vm.load(
    options(changed.program, plugin.commands),
    JSON.parse(JSON.stringify(vm.save())),
  )
  expect(result.kind).toBe('changed')
  expect(result.report.issues).toMatchObject([{ label: 'sub', reason: 'container', depth: 0 }])
})

it('retains the id from the old lock and reports both signatures when only the dialogue speaker changes in C5.2', () => {
  const original = build(source)
  const changed = build(
    source.replace('我们并肩走在回家的路上。', 'hina: 我们并肩走在回家的路上。'),
    original.locks,
  )
  const oldNode = original.program.labels.walk_home?.body.find((n) => n.op === 'vn.say')
  const newNode = changed.program.labels.walk_home?.body.find((n) => n.op === 'vn.say')
  expect(newNode?.id).toBe(oldNode?.id)
  expect(newNode?.sig).not.toBe(oldNode?.sig)
  const plugin = stubs()
  const vm = Vm.start(options(original.program, plugin.commands))
  irOf.set(vm, original.program)
  until(vm, (v) => current(v)?.node.id === oldNode?.id)
  const result = Vm.load(
    options(changed.program, plugin.commands),
    JSON.parse(JSON.stringify(vm.save())),
  )
  expect(result.kind).toBe('changed')
  expect(result.report.issues).toMatchObject([
    {
      reason: 'sig',
      expected: oldNode?.sig,
      actual: newNode?.sig,
      node: oldNode?.id,
      label: 'walk_home',
    },
  ])
})
