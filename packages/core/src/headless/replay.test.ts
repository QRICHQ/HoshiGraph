import { expect, it } from 'vitest'
import type { Recording, VmOptions } from '../index'
import { Recorder, replay, Vm } from '../index'
import { end, node, options, program, set, textSpeedStub } from '../vm/test-support'
import { sequence } from './answers'
import { drive } from './drive'

function setup(): VmOptions {
  return options(
    program([node('one', 'p.say'), node('two', 'p.say'), node('three', 'p.say'), end]),
    {
      'p.say': {
        foreground: true,
        run: (ctx) => ctx.park(null),
        wake(ctx, _data, signal) {
          if (signal.kind === 'input' && signal.input.kind === 'bad') throw new Error('bad input')
          if (signal.kind === 'input' && signal.input.kind === 'random')
            ctx.update('vars', (vars) => {
              vars.n = ctx.random.int(0, 9999)
            })
          return ctx.done()
        },
        prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
      },
    },
  )
}
function step(vm: Vm, kind = 'next') {
  vm.input({ kind })
  vm.advance(0)
}
function file(): Recording {
  const rec = Recorder.start(setup())
  step(rec.vm)
  return rec.recording()
}

it('同一录制两次重放结果一致，applied 等于条目数', () => {
  const r = file(),
    a = replay(r, setup()),
    b = replay(r, setup())
  expect(a.ok).toBe(true)
  expect(a.applied).toBe(r.entries.length)
  expect(a.vm?.save()).toEqual(b.vm?.save())
})
it('逐条 hash/tick/op 发散定位，没有 hash 的条目不比较', () => {
  const r = file()
  const entry = r.entries[1]
  if (!entry) throw new Error('missing entry')
  entry.hash = 'wrong'
  expect(replay(r, setup()).divergence).toMatchObject({
    entry: 1,
    reason: 'hash',
    expected: 'wrong',
  })
  delete entry.hash
  expect(replay(r, setup()).ok).toBe(true)
  entry.tick = 1
  if (entry.op === 'advance') entry.to = 1
  expect(replay(r, setup()).divergence).toMatchObject({ entry: 1, reason: 'tick' })
  r.entries = [{ op: 'rollback', tick: 0 }]
  expect(replay(r, setup()).divergence).toMatchObject({ entry: 0, reason: 'op' })
})
it('随机种子在最早受影响处发散（start 包含 rng.seed），随机剧本确定重放', () => {
  const rec = Recorder.start(setup())
  step(rec.vm, 'random')
  expect(replay(rec.recording(), setup()).ok).toBe(true)
  const r = rec.recording()
  r.options.seed++
  expect(replay(r, setup()).divergence).toMatchObject({ entry: -1, reason: 'hash' })
  // When the changed initial state is explicitly accepted, random execution diverges too.
  const other = Recorder.start({ ...setup(), seed: r.options.seed })
  r.start = other.recording().start
  delete r.entries[0]?.hash // queued input also hashes the seed
  expect(replay(r, setup()).divergence).toMatchObject({ entry: 1, reason: 'hash' })
})
it('内容和 runtime 变化标记但继续重放，其他游戏 HS6040', () => {
  const rec = Recorder.start({
    ...setup(),
    game: { id: 'a', version: '1' },
    content: { ir: 'one', plugins: {} },
  })
  step(rec.vm)
  const r = rec.recording()
  r.runtime = 'old'
  const result = replay(r, { ...setup(), content: { ir: 'two', data: 'data', plugins: {} } })
  expect(result).toMatchObject({ ok: true, contentChanged: true, runtimeChanged: true })
  expect(replay(r, setup()).contentChanged).toBeNull()
  expect(() => replay(r, { ...setup(), game: { id: 'b', version: '1' } })).toThrow(
    expect.objectContaining({ code: 'HS6040' }),
  )
})
it('load 不匹配返回 -1/load，无 VM 时为 null，绝不创建替代 VM', () => {
  const opts = setup(),
    save = Vm.start(opts).save(),
    rec = Recorder.load(opts, save)
  if (rec.kind !== 'resumed') throw new Error('expected resumed')
  const r = rec.recorder.recording()
  const changed = { ...opts, program: program([node('replacement', 'p.say'), end]) }
  expect(replay(r, changed)).toMatchObject({
    ok: false,
    vm: null,
    divergence: { entry: -1, reason: 'load' },
  })
  r.initial.restart = true
  expect(replay(r, opts)).toMatchObject({ ok: false, divergence: { entry: -1, reason: 'load' } })
  expect(replay(r, opts).vm).toBeInstanceOf(Vm)
  const removed = { ...opts, program: { ...opts.program, labels: {} } }
  expect(replay(r, removed)).toMatchObject({ vm: null, divergence: { entry: -1, reason: 'load' } })
  r.initial.save = {} as never
  expect(() => replay(r, opts)).toThrow(expect.objectContaining({ code: 'HS6039' }))
})
it('多次回滚前滚、分支清除前滚、出错后回滚全都可重放', () => {
  const rec = Recorder.start(setup()),
    vm = rec.vm
  step(vm)
  step(vm)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollforward()).toBe(true)
  step(vm, 'other')
  expect(vm.rollforward()).toBe(false)
  step(vm, 'bad')
  expect(vm.status).toBe('halted')
  expect(vm.rollback()).toBe(true)
  step(vm)
  step(vm)
  const r = rec.recording(),
    result = replay(r, setup())
  expect(result.ok).toBe(true)
  expect(result.applied).toBe(r.entries.length)
  expect(result.vm?.state).toEqual(vm.state)
})
it('C3 文字速度改变同组回答的结果，中途设置被录制且重放一致（阶段 4 改用 std-vn，D137）', () => {
  const opts = options(program([node('say', 'p.say'), end]), { 'p.say': textSpeedStub() })
  const answers = [{ input: { kind: 'action', name: 'advance' } }] as const
  const fast = Vm.start({ ...opts, settings: { textSpeed: 0 } }),
    slow = Vm.start({ ...opts, settings: { textSpeed: 40 } })
  expect(drive(fast, sequence(answers)).outcome).toBe('ended')
  expect(drive(slow, sequence(answers)).outcome).toBe('stopped')
  const rec = Recorder.start({ ...opts, settings: { textSpeed: 40 } })
  rec.vm.input({ kind: 'setting', name: 'textSpeed', value: 0 })
  expect(drive(rec.vm, sequence(answers)).outcome).toBe('ended')
  const r = rec.recording()
  expect(r.entries[0]).toMatchObject({ op: 'input', input: { kind: 'setting', value: 0 } })
  expect(replay(r, opts).ok).toBe(true)
  expect(replay(r, opts).vm?.state).toEqual(replay(r, opts).vm?.state)
  if (r.entries[0]?.op === 'input') r.entries[0].input.value = 40
  expect(replay(r, opts).divergence).toMatchObject({ entry: 0, reason: 'hash' })
})

it('无 maxArgs 的函数参数错误诊断仍为 JSON，可录制和重放', () => {
  const opts = options(
    program([set('bad', 'value', { call: 'p.fn', args: [] }), end]),
    {},
    {
      functions: { 'p.fn': { minArgs: 1, effect: 'read', call: () => null } },
    },
  )
  const rec = Recorder.start(opts)
  expect(rec.vm.status).toBe('halted')
  expect(rec.vm.diagnostic).toMatchObject({
    code: 'HS6009',
    params: { name: 'p.fn', min: 1, actual: 0 },
  })
  expect(rec.vm.diagnostic?.params).not.toHaveProperty('max')
  expect(replay(rec.recording(), opts).ok).toBe(true)
})
