import * as script from '@hoshigraph/script'
import { canonicalJson, fnv1a64, type JsonValue } from '@hoshigraph/script'
import { describe, expect, it, vi } from 'vitest'
import type { EffectRecord, Recording, VmOperation, VmOptions } from '../index'
import { Vm } from '../index'
import { end, node, options, program } from '../vm/test-support'
import * as hashing from './hash'
import { Recorder } from './recorder'
import { validateRecording } from './recording'
import { replay } from './replay'

function setup(): VmOptions {
  return options(program([node('one', 'p.say'), node('two', 'p.say'), end]), {
    'p.say': {
      foreground: true,
      run(ctx) {
        ctx.effect({ name: ctx.node.id }, { duration: 0 })
        return ctx.park(null)
      },
      wake(ctx) {
        ctx.effect({ name: 'wake' }, { duration: 0 })
        return ctx.done()
      },
      prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
    },
  })
}
function recording(): Recording {
  const rec = Recorder.start(setup())
  rec.vm.input({ kind: 'next' })
  rec.vm.advance(0)
  return rec.recording()
}
it('操作条目一一对应，相邻 advance 合并，中间 input 分隔，快照重复读取独立', () => {
  const rec = Recorder.start(setup())
  rec.vm.advance(1)
  rec.vm.advance(2)
  rec.vm.input({ kind: 'next' })
  rec.vm.advance(0)
  rec.vm.advance(4)
  const file = rec.recording()
  expect(file.entries.map((e) => e.op)).toEqual(['advance', 'input', 'advance'])
  expect(file.entries[0]).toMatchObject({ tick: 0, to: 3 })
  expect(file.entries[2]).toMatchObject({ tick: 3, to: 7 })
  expect(file.options).toEqual({
    seed: 42,
    entry: 'start',
    rollback: 200,
    stepLimit: 100000,
    dev: true,
  })
  expect(file.initial).toEqual({
    persistent: {},
    read: [],
    settings: {},
    save: null,
    restart: false,
  })
  expect(rec.recording()).toEqual(file)
  file.entries.length = 0
  file.initial.settings.x = 3
  expect(rec.recording().entries).toHaveLength(3)
  expect(rec.recording().initial.settings).toEqual({})
  expect(replay(JSON.parse(JSON.stringify(rec.recording())), setup()).ok).toBe(true)
})
it('哈希延迟计算，1000 帧推进仅一次条目哈希，重复读取不重算', () => {
  const spy = vi.spyOn(hashing, 'stateHash')
  const rec = Recorder.start(setup())
  expect(spy).toHaveBeenCalledTimes(0)
  for (let n = 0; n < 1000; n++) rec.vm.advance(16)
  expect(spy).toHaveBeenCalledTimes(1) // start finalized at the first operation
  expect(rec.recording().entries).toHaveLength(1)
  expect(spy).toHaveBeenCalledTimes(2)
  rec.recording()
  expect(spy).toHaveBeenCalledTimes(2)
  rec.vm.input({ kind: 'next' })
  expect(spy).toHaveBeenCalledTimes(2)
  rec.recording()
  expect(spy).toHaveBeenCalledTimes(3)
  spy.mockRestore()
})
it('动效归属 start 和各条目，调用方 effect/log/operation 均收到通知，抛出也不阻断录制', () => {
  const effects: EffectRecord[] = [],
    ops: VmOperation[] = [],
    logs: unknown[] = []
  const spy = vi.spyOn(hashing, 'stateHash')
  const rec = Recorder.start({
    ...setup(),
    host: {
      effect(e) {
        effects.push(e)
        throw new Error('sink')
      },
      operation(o) {
        ops.push(o)
        throw new Error('sink')
      },
      log: (e) => {
        logs.push(e)
      },
    },
  })
  rec.vm.input({ kind: 'next' })
  rec.vm.advance(0)
  rec.recording()
  expect(effects).toHaveLength(3)
  expect(ops.map((o) => o.op)).toEqual(['input', 'advance'])
  expect(spy.mock.calls.map((c) => c[0].effects.length)).toEqual([1, 0, 2])
  expect(replay(rec.recording(), setup()).ok).toBe(true)
  spy.mockRestore()
  const prod = Recorder.start({ ...setup(), dev: false, host: { log: (e) => logs.push(e) } })
  prod.vm.emit('gone', 'x')
  expect(logs).toMatchObject([{ kind: 'stale-context' }])
})
it('从 resumed 和 restart 创建录制保留原始存档及标志并可重放', () => {
  const opts = setup(),
    save = JSON.parse(JSON.stringify(Vm.start(opts).save()))
  save.extra = 'kept'
  const resumed = Recorder.load(opts, save)
  expect(resumed.kind).toBe('resumed')
  if (resumed.kind === 'resumed') {
    expect(resumed.recorder.recording().initial).toMatchObject({ save, restart: false })
    expect(replay(resumed.recorder.recording(), opts).ok).toBe(true)
  }
  const changedOptions = { ...opts, program: program([node('replacement', 'p.say'), end]) }
  const changed = Recorder.load(changedOptions, save)
  expect(changed.kind).toBe('changed')
  if (changed.kind === 'changed') {
    if (!changed.restart) throw new Error('missing restart')
    const rec = changed.restart()
    expect(rec.recording().initial).toMatchObject({ save, restart: true })
    rec.vm.input({ kind: 'next' })
    rec.vm.advance(0)
    expect(replay(rec.recording(), changedOptions).ok).toBe(true)
  }
})
it('结构哈希遵循标量、数组和排序键的定义，共享子树按身份缓存', () => {
  const opts = setup()
  opts.program.state.big = Array.from({ length: 5000 }, (_, n) => n)
  const vm = Vm.start(opts),
    capture = new hashing.Capture()
  function reference(value: JsonValue): string {
    if (value === null || typeof value !== 'object') return fnv1a64(canonicalJson(value))
    const body = Array.isArray(value)
      ? `[${value.map(reference).join(',')}]`
      : `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${reference(value[key] as JsonValue)}`)
          .join(',')}}`
    return fnv1a64(body)
  }
  const first = capture.take(vm)
  expect(hashing.stateHash(first)).toBe(reference(first as unknown as JsonValue))
  const spy = vi.spyOn(script, 'fnv1a64')
  vm.input({ kind: 'setting', name: 'speed', value: 40 })
  const next = capture.take(vm)
  expect(next).not.toBe(first)
  expect(next.effects).not.toBe(first.effects)
  expect(next.state).toBe(first.state)
  expect(hashing.stateHash(next)).not.toBe(hashing.stateHash(first))
  expect(spy.mock.calls.length).toBeLessThan(20)
  spy.mockRestore()
  const a = { ...next, settings: { a: 1, b: [2, 3] } },
    b = { ...next, settings: { b: [2, 3], a: 1 } }
  expect(hashing.stateHash(a)).toBe(hashing.stateHash(b))
  expect(hashing.stateHash({ ...b, settings: { b: [3, 2], a: 1 } })).not.toBe(hashing.stateHash(a))
})
it('已读取录制后再合并推进使用新动效数组，缓存不会掩盖后续动效', () => {
  const opts = options(program([node('timer', 'p.timer'), end]), {
    'p.timer': {
      run: (ctx) => ctx.park(null, { wakeAfter: 1 }),
      wake(ctx) {
        ctx.effect({ tick: ctx.now }, { duration: 0 })
        return ctx.park(null, { wakeAfter: 1 })
      },
    },
  })
  const rec = Recorder.start(opts)
  rec.vm.advance(1)
  const first = rec.recording()
  rec.vm.advance(1)
  const second = rec.recording()
  expect(first.entries).toHaveLength(1)
  expect(second.entries).toHaveLength(1)
  expect(first.entries[0]).toMatchObject({ to: 1 })
  expect(second.entries[0]).toMatchObject({ to: 2 })
  expect(replay(first, opts).ok).toBe(true)
  expect(replay(second, opts).ok).toBe(true)
})

describe('录制结构校验 HS6043 指针', () => {
  const paths = [
    '/format',
    '/runtime',
    '/game',
    '/content',
    '/options',
    '/initial',
    '/start',
    '/entries',
    '/options/seed',
    '/options/entry',
    '/options/rollback',
    '/options/stepLimit',
    '/options/dev',
    '/initial/persistent',
    '/initial/read',
    '/initial/settings',
    '/initial/save',
    '/initial/restart',
    '/entries/0/op',
    '/entries/0/tick',
    '/entries/0/input',
    '/entries/1/to',
  ]
  it.each(paths)('缺失必需键 %s', (path) => {
    const file = recording() as unknown as Record<string, unknown>
    const keys = path.slice(1).split('/'),
      key = keys.pop() as string
    let obj = file
    for (const k of keys) obj = obj[k] as Record<string, unknown>
    delete obj[key]
    expect(() => validateRecording(file)).toThrow(
      expect.objectContaining({ code: 'HS6043', params: { path } }),
    )
  })
  it.each([
    ['/format', 2],
    ['/runtime', 2],
    ['/game', []],
    ['/content', []],
    ['/options', []],
    ['/initial', []],
    ['/entries', {}],
    ['/start', 1],
    ['/options/seed', -1],
    ['/options/entry', null],
    ['/options/rollback', -1],
    ['/options/stepLimit', 0],
    ['/options/dev', 1],
    ['/initial/persistent', []],
    ['/initial/read', {}],
    ['/initial/settings', []],
    ['/initial/restart', 1],
    ['/entries/0/op', 'bad'],
    ['/entries/0/tick', -1],
    ['/entries/0/input', []],
    ['/entries/1/to', -1],
    ['/entries/0/hash', 2],
  ])('错误类型 %s', (path, value) => {
    const file = recording() as unknown as Record<string, unknown>
    const keys = String(path).slice(1).split('/'),
      key = keys.pop() as string
    let obj = file
    for (const k of keys) obj = obj[k] as Record<string, unknown>
    obj[key] = value
    expect(() => validateRecording(file)).toThrow(
      expect.objectContaining({ code: 'HS6043', params: { path } }),
    )
  })
  it.each(['', '/options', '/initial', '/entries/0'])('拒绝未知键 %s', (parent) => {
    const file = recording() as unknown as Record<string, unknown>
    let obj = file
    for (const key of parent.split('/').filter(Boolean)) obj = obj[key] as Record<string, unknown>
    obj['a/b~c'] = true
    expect(() => validateRecording(file)).toThrow(
      expect.objectContaining({ code: 'HS6043', params: { path: `${parent}/a~1b~0c` } }),
    )
  })
  it('game/content 未知键及必需字段，输入事件形状、非 JSON 和数组元素', () => {
    const cases: [string, (r: Recording) => void][] = [
      [
        '/game/id',
        (r) => {
          r.game = { version: '1' } as never
        },
      ],
      [
        '/game/version',
        (r) => {
          r.game = { id: 'x' } as never
        },
      ],
      [
        '/game/extra',
        (r) => {
          r.game = { id: 'x', version: '1', extra: 1 } as never
        },
      ],
      [
        '/content/ir',
        (r) => {
          r.content = { plugins: {} } as never
        },
      ],
      [
        '/content/plugins',
        (r) => {
          r.content = { ir: 'i' } as never
        },
      ],
      [
        '/content/data',
        (r) => {
          r.content = { ir: 'i', plugins: {}, data: 1 } as never
        },
      ],
      [
        '/content/extra',
        (r) => {
          r.content = { ir: 'i', plugins: {}, extra: 1 } as never
        },
      ],
      [
        '/content/plugins/p',
        (r) => {
          r.content = { ir: 'i', plugins: { p: 1 } } as never
        },
      ],
      [
        '/initial/read/0',
        (r) => {
          r.initial.read = [1] as never
        },
      ],
      [
        '/entries/0/input/kind',
        (r) => {
          r.entries[0] = { op: 'input', tick: 0, input: {} } as never
        },
      ],
      [
        '/entries/0/input/target',
        (r) => {
          r.entries[0] = { op: 'input', tick: 0, input: { kind: 'event' } }
        },
      ],
      [
        '/initial/settings/x',
        (r) => {
          r.initial.settings.x = NaN
        },
      ],
    ]
    for (const [path, change] of cases) {
      const file = recording()
      change(file)
      expect(() => validateRecording(file)).toThrow(
        expect.objectContaining({ code: 'HS6043', params: { path } }),
      )
    }
  })
})
it('同一 changed 结果多次 restart 的录制相互独立，迁移只在 load 时执行一次', () => {
  const old = { ...setup(), game: { id: 'g', version: '1' } }
  const save = Vm.start(old).save()
  let migrations = 0
  const opts: VmOptions = {
    ...old,
    game: { id: 'g', version: '2' },
    program: program([node('replacement', 'p.say'), end]),
    migrate(s) {
      migrations++
      return s
    },
  }
  const result = Recorder.load(opts, save)
  if (result.kind !== 'changed') throw new Error('expected changed')
  if (!result.restart) throw new Error('missing restart')
  const a = result.restart(),
    b = result.restart()
  expect(migrations).toBe(1)
  a.vm.input({ kind: 'next' })
  a.vm.advance(0)
  expect(a.recording().entries).toHaveLength(2)
  expect(b.recording().entries).toHaveLength(0)
  const recordedA = a.recording()
  b.vm.advance(5)
  expect(b.recording().entries).toHaveLength(1)
  expect(a.recording()).toEqual(recordedA)
  expect(replay(a.recording(), opts).ok).toBe(true)
  expect(replay(b.recording(), opts).ok).toBe(true)
})

it('preserves the serialized main-only save and recording from 8497ca6', () => {
  const opts = options(program([node('roll', 'p.roll'), end]), {
    'p.roll': {
      run(ctx) {
        return ctx.park(ctx.random.int(1, 6))
      },
    },
  })
  const rec = Recorder.start(opts)
  const bytes = [rec.vm.state, rec.vm.save(), rec.recording()].map((value) =>
    fnv1a64(JSON.stringify(value)),
  )
  expect(rec.vm.state.rng).not.toHaveProperty('streams')
  expect(bytes).toEqual(['3c7cf23f68d54b75', '66d367cd18426c19', 'c52caf9e36dc593e'])
})
