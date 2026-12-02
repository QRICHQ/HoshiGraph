import { type CompileInput, compile, type IRProgram } from '@hoshigraph/script'
import { testEnvironment } from '@hoshigraph/script/testing'
import { expect, it, vi } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import { resolveState } from './resolve'
import type { SaveData } from './save'
import { copy, type Fiber } from './state'
import { options, stubs } from './test-support'
import { Vm } from './vm'

type LockInput = NonNullable<CompileInput['locks']>[number]

function build(text: string, locks?: LockInput[]) {
  const result = compile({
    files: [{ path: 'test.hoshi', text }],
    locks,
    env: testEnvironment([
      {
        id: 'p',
        version: '1.0.0',
        commands: {
          bg: {
            body: 'script',
            args: { text: { type: 'text', positional: 0 }, n: { type: 'number' } },
            events: { fire: {} },
          },
        },
      },
    ]),
  })
  if (!result.program) throw Error(JSON.stringify(result.diagnostics))
  return {
    program: result.program,
    locks: result.locks.filter((l): l is LockInput => l.text !== null),
  }
}
function commands(): Record<string, CommandDefinition> {
  return {
    ...stubs().commands,
    'p.bg': {
      events: { fire: {} },
      args: { text: { type: 'text' } },
      run: (c) => c.detach(null, { wakeAfter: 100 }),
      wake: (c) => c.park(null),
    },
  }
}
function synthetic(ir: IRProgram, id: string, target: string, instance: string): Fiber {
  const node = ir.labels.handler?.body[0]
  if (!node) throw Error('handler')
  return {
    id,
    kind: 'handler',
    epoch: 0,
    effectsUntil: 0,
    handler: { target, id: 'synthetic', event: { target, name: 'fire', args: [] } },
    frames: [
      {
        label: 'handler',
        locals: {},
        path: [
          { node: node.id, sig: node.sig, instance, args: {}, wait: { kind: 'park', data: null } },
        ],
      },
    ],
  }
}
it('drops an entire background fiber on signature change, removes handlers until all targets are live and preserves remaining lock order', () => {
  const text = '# start\n@bg "clock" n=1\n主线\n@end\n# handler\n处理器\n@end'
  const old = build(text),
    next = build(text.replace('n=1', 'n=2'), old.locks)
  const defs = commands(),
    cancel = vi.fn()
  defs['vn.say'] = { ...defs['vn.say'], cancel }
  const vm = Vm.start(options(old.program, defs))
  const save: SaveData = JSON.parse(JSON.stringify(vm.save()))
  const bg = save.state.fibers.find((f) => f.kind === 'background') as Fiber
  const target = bg.frames[0]?.path[0]?.instance as string
  // Independent saved handler positions isolate target liveness from path failures.
  const a = synthetic(old.program, 'f100', target, 'i101')
  const b = synthetic(old.program, 'f102', 'i101', 'i103')
  const kept = synthetic(
    old.program,
    'f104',
    save.state.fibers[0]?.frames[0]?.path[0]?.instance as string,
    'i105',
  )
  save.state.fibers.push(b, a, kept) // Dependent precedes its target: requires another pass.
  save.state.foreground.push('f102', 'f100', 'f104')
  save.state.seq = 105
  save.state.timers.push({ id: 't106', fiber: 'f100', instance: 'i101', at: 10 })
  save.state.seq = 106
  const before = copy(save)
  const result = Vm.load(options(next.program, defs), save)
  expect(result.kind).toBe('changed')
  expect(result.report.issues).toMatchObject([
    { fiber: bg.id, reason: 'sig' },
    { fiber: 'f102', reason: 'target', depth: null, node: null },
    { fiber: 'f100', reason: 'target' },
  ])
  expect(result.report.discarded).toEqual([bg.id, 'f102', 'f100'])
  expect(result.report.restart).toBeNull()
  expect(cancel).not.toHaveBeenCalled()
  if (result.kind !== 'changed' || !result.restart) throw Error('restart')
  const restarted = result.restart()
  expect(restarted.diagnostic).toBeUndefined()
  expect(restarted.state.foreground).toEqual([save.state.foreground[0], 'f104'])
  expect(restarted.state.fibers.map((f) => f.id)).toEqual([save.state.fibers[0]?.id, 'f104'])
  expect(restarted.state.fibers[0]).toEqual(save.state.fibers[0])
  expect(restarted.state.timers).toEqual([])
  expect(save).toEqual(before)
})
it('drops the lock-holding background handler if any of its call frames fails validation', () => {
  const text =
    '# start\n@bg "clock" n=1\n    @on fire [interrupt]\n        @call sub\n主线\n@end\n# sub\n处理器台词'
  const old = build(text),
    next = build(text.replace('处理器台词', 'hina: 处理器台词'), old.locks)
  const defs = commands(),
    vm = Vm.start(options(old.program, defs))
  const target = vm.state.fibers.find((f) => f.kind === 'background')?.frames[0]?.path[0]
    ?.instance as string
  vm.input({ kind: 'event', target, name: 'fire', args: [] })
  vm.advance(0)
  const handler = vm.state.fibers.find((f) => f.kind === 'handler')
  expect(handler?.frames).toHaveLength(2)
  const result = Vm.load(options(next.program, defs), JSON.parse(JSON.stringify(vm.save())))
  expect(result.report.issues).toMatchObject([
    { fiber: handler?.id, frame: 1, label: 'sub', reason: 'sig' },
  ])
  expect(result.report.discarded).toEqual([handler?.id])
  if (result.kind !== 'changed' || !result.restart) throw Error('restart')
  expect(result.restart().state.foreground).toHaveLength(1)
})
it('clears dead instances and delay timers on restart inside a main inline handler and preserves the queue and blocks', () => {
  const text =
    '# start\n@choice timeout=6s\n    - 继续\n        选项台词\n    @on timeout\n        处理器台词\n@end'
  const old = build(text),
    next = build(text.replace('处理器台词', 'hina: 处理器台词'), old.locks)
  const defs = commands(),
    vm = Vm.start(options(old.program, defs))
  vm.advance(6000)
  const save: SaveData = JSON.parse(JSON.stringify(vm.save()))
  const main = save.state.fibers[0] as Fiber
  const target = main.frames[0]?.path[0]?.instance as string
  save.state.blocks.kept = { once: true }
  save.state.queue.push({
    tick: 7000,
    seq: ++save.state.seq,
    event: { target, name: 'timeout', args: [] },
  })
  save.state.timers.push(
    { id: `t${++save.state.seq}`, fiber: main.id, instance: target, at: 8000 },
    { id: `t${++save.state.seq}`, fiber: main.id, at: 9000 },
  )
  const resolved = resolveState(next.program, save.state)
  expect(resolved.issues).toMatchObject([{ reason: 'sig', depth: 1 }])
  expect(resolved.state.timers).toEqual([])
  expect(resolved.state.queue).toBe(save.state.queue)
  expect(resolved.state.blocks).toBe(save.state.blocks)
  const logs: string[] = []
  const result = Vm.load(
    options(next.program, defs, { host: { log: (e) => logs.push(e.kind) } }),
    save,
  )
  if (result.kind !== 'changed' || !result.restart) throw Error('restart')
  const restarted = result.restart()
  expect(restarted.diagnostic).toBeUndefined()
  expect(restarted.state.queue).toEqual(save.state.queue)
  restarted.advance(1000)
  expect(logs).toContain('dropped-event')
})
it('removes dependent handlers after a main restart kills their target and resolves an empty path exactly', () => {
  const text = '# start\n原台词\n@end\n# handler\n处理器\n@end'
  const old = build(text),
    next = build(text.replace('原台词', 'hina: 原台词'), old.locks)
  const defs = commands(),
    vm = Vm.start(options(old.program, defs))
  const save: SaveData = JSON.parse(JSON.stringify(vm.save()))
  save.state.fibers.push(
    synthetic(
      old.program,
      'f10',
      save.state.fibers[0]?.frames[0]?.path[0]?.instance as string,
      'i11',
    ),
  )
  save.state.foreground.push('f10')
  save.state.seq = 11
  const result = Vm.load(options(next.program, defs), save)
  expect(result.report.issues.map((i) => i.reason)).toEqual(['sig', 'target'])
  expect(result.report.discarded).toEqual(['f10'])
  const empty = copy(save.state)
  empty.fibers = [empty.fibers[0] as Fiber]
  empty.foreground = [empty.fibers[0]?.id as string]
  const frame = empty.fibers[0]?.frames[0]
  if (frame) frame.path = []
  expect(resolveState(old.program, empty).issues).toEqual([])
})
