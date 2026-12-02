import { describe, expect, it } from 'vitest'
import { RuntimeError } from '../diagnostics'
import type { CommandContext, CommandDefinition, MountContext } from '../plugin/types'
import type { Input, JsonObject, Prompt, VmOperation } from './state'
import { end, lit, loadVm, node, options, program } from './test-support'
import { Vm } from './vm'

const parked: CommandDefinition = {
  foreground: true,
  run: (ctx) => ctx.park(null),
  wake: (ctx) => ctx.done(),
  prompt: () => ({ kind: 'say', default: { kind: 'action', name: 'advance' } }),
}
function setup(command: CommandDefinition = parked) {
  return options(program([node('one', 'p.say'), node('two', 'p.say'), end]), { 'p.say': command })
}
function failure(fn: () => unknown, code: string, path?: string) {
  try {
    fn()
    throw new Error('expected error')
  } catch (error) {
    expect(error).toBeInstanceOf(RuntimeError)
    expect(error).toMatchObject({ code, ...(path ? { params: { path } } : {}) })
  }
}

describe('queries the foreground prompt without changing state', () => {
  it('returns the park location and reevaluates prompt text against current variables on each query', () => {
    const opts = options(
      program(
        [node('one', 'p.say', { text: { text: [{ expr: { var: 'n', scope: 'state' } }] } }), end],
        { n: 1 },
      ),
      {
        'p.say': {
          ...parked,
          args: { text: { type: 'text' } },
          wake(ctx) {
            ctx.update('vars', (v) => {
              v.n = 2
            })
            return ctx.park(null)
          },
          prompt: (ctx) => ({ kind: 'say', show: ctx.args.text as Prompt['show'] }),
        },
      },
    )
    const vm = Vm.start(opts)
    const state = vm.state
    expect(vm.prompt()).toMatchObject({
      fiber: 'f1',
      instance: 'i2',
      label: 'start',
      node: { id: 'one', op: 'p.say' },
    })
    expect(JSON.stringify(vm.prompt()?.prompt?.show)).toContain('1')
    expect(vm.state).toBe(state)
    vm.input({ kind: 'change' })
    vm.advance(0)
    expect(JSON.stringify(vm.prompt()?.prompt?.show)).toContain('2')
  })
  it.each([undefined, null])('returns prompt:null for the missing description %s', (value) => {
    expect(Vm.start(setup({ ...parked, prompt: () => value })).prompt()?.prompt).toBeNull()
  })
  it('returns prompt:null without a callback and null for background, delay, child waits, ended and halted states', () => {
    expect(
      Vm.start(setup({ foreground: true, run: (ctx) => ctx.park(null) })).prompt()?.prompt,
    ).toBeNull()
    expect(Vm.start(setup({ ...parked, foreground: false })).prompt()).toBeNull()
    expect(
      Vm.start(options(program([node('wait', 'core.wait', { duration: lit(4) }), end]))).prompt(),
    ).toBeNull()
    expect(
      Vm.start(
        options(
          program([
            node('body', 'p.body', {}, { body: [node('wait', 'core.wait', { duration: lit(4) })] }),
            end,
          ]),
          {
            'p.body': { foreground: true, body: 'script', run: (ctx) => ctx.enterBody() },
          },
        ),
      ).prompt(),
    ).toBeNull()
    expect(Vm.start(options(program([end]))).prompt()).toBeNull()
    expect(Vm.start(options(program([node('bad', 'missing')]))).prompt()).toBeNull()
  })
  it.each([
    [4, '/'],
    [{}, '/kind'],
    [{ kind: '' }, '/kind'],
    [{ kind: 2 }, '/kind'],
    [{ kind: 'x', extra: true }, '/extra'],
    [{ kind: 'x', show: undefined }, '/show'],
    [{ kind: 'x', options: {} }, '/options'],
    [{ kind: 'x', options: [null] }, '/options/0'],
    [{ kind: 'x', options: [{ input: { kind: 'x' } }] }, '/options/0/label'],
    [{ kind: 'x', options: [{ label: 1, input: {} }] }, '/options/0/input/kind'],
    [{ kind: 'x', options: [{ label: 1, input: { kind: 'x' }, extra: 1 }] }, '/options/0/extra'],
    [{ kind: 'x', default: [] }, '/default'],
    [{ kind: 'x', default: {} }, '/default/kind'],
    [{ kind: 'x', default: { kind: 'event' } }, '/default/target'],
    [{ kind: 'x', default: { kind: 'event', target: 'i' } }, '/default/name'],
    [{ kind: 'x', default: { kind: 'event', target: 'i', name: 'n' } }, '/default/args'],
    [{ kind: 'x', show: NaN }, '/show'],
  ])('throws HS6045 with a pointer for invalid description case %#', (value, path) => {
    const vm = Vm.start(setup({ ...parked, prompt: () => value as Prompt }))
    failure(() => vm.prompt(), 'HS6045', path as string)
    expect(vm.status).toBe('running')
  })
  it('preserves state and keeps running on exceptions, thenables, emit/update/random and reentry', () => {
    let vm: Vm
    const callbacks: [CommandDefinition['prompt'], string][] = [
      [
        () => {
          throw new Error('broken')
        },
        'HS6021',
      ],
      [() => Promise.resolve(null) as unknown as Prompt, 'HS6033'],
      [
        (ctx) => {
          ctx.emit('x')
          return null
        },
        'HS6025',
      ],
      [
        (ctx) => {
          ;(ctx as CommandContext).update('vars', () => ({}))
          return null
        },
        'HS6025',
      ],
      [
        (ctx) => {
          ;(ctx as CommandContext).random.next()
          return null
        },
        'HS6025',
      ],
      [
        () => {
          vm.input({ kind: 'x' })
          return null
        },
        'HS6034',
      ],
      [
        () => {
          vm.emit('i2', 'x')
          return null
        },
        'HS6034',
      ],
      [
        () => {
          vm.save()
          return null
        },
        'HS6034',
      ],
    ]
    for (const [prompt, code] of callbacks) {
      vm = Vm.start(setup({ ...parked, prompt }))
      const state = vm.state
      failure(() => vm.prompt(), code)
      expect(vm.status).toBe('running')
      expect(vm.state).toBe(state)
    }
  })
})

it('reads timers and future queue entries for nextTick without copying a large committed state', () => {
  const opts = options(
    program([node('wait', 'core.wait', { duration: lit(8) }), end], { big: Array(5000).fill(0) }),
  )
  const vm = Vm.start(opts)
  expect(vm.nextTick()).toBe(8)
  const save = JSON.parse(JSON.stringify(vm.save()))
  save.state.queue.push({ tick: 3, seq: ++save.state.seq, input: { kind: 'x' } })
  const loaded = loadVm(opts, save),
    state = loaded.state
  for (let n = 0; n < 100; n++) expect(loaded.nextTick()).toBe(3)
  expect(loaded.state).toBe(state)
  expect(Vm.start(setup()).nextTick()).toBeNull()
})

it.each([null, [], 3, { n: undefined }, { n: Infinity }])(
  'throws RangeError for invalid initial settings case %#',
  (settings) => {
    expect(() => Vm.start({ ...setup(), settings: settings as JsonObject })).toThrow(RangeError)
  },
)
it('applies settings immediately with safe own keys outside the queue, step count, saves and rollback', () => {
  const initial = { textSpeed: 40 },
    opts = { ...setup(), settings: initial, stepLimit: 10 }
  const vm = Vm.start(opts)
  initial.textSpeed = 99
  expect(vm.settings.textSpeed).toBe(40)
  const state = vm.state
  for (let n = 0; n < 100; n++) vm.input({ kind: 'setting', name: 'textSpeed', value: n })
  vm.input({ kind: 'setting', name: '__proto__', value: { safe: true } })
  expect(vm.state).toBe(state)
  expect(vm.status).toBe('running')
  expect(Object.hasOwn(vm.settings, '__proto__')).toBe(true)
  expect(Object.getPrototypeOf(vm.settings)).toBe(Object.prototype)
  expect(vm.save()).not.toHaveProperty('settings')
  expect(vm.save().state).not.toHaveProperty('settings')
  expect(Object.isFrozen(vm.settings)).toBe(true)
  vm.input({ kind: 'next' })
  vm.advance(0)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollforward()).toBe(true)
  expect(vm.settings.textSpeed).toBe(99)
  const loaded = loadVm({ ...opts, settings: { textSpeed: 7 } }, vm.save())
  expect(loaded.settings.textSpeed).toBe(7)
  const changed = Vm.load(
    { ...opts, program: program([node('replacement', 'p.say'), end]), settings: { textSpeed: 8 } },
    vm.save(),
  )
  expect(changed.kind).toBe('changed')
  if (changed.kind === 'changed') expect(changed.restart?.().settings.textSpeed).toBe(8)
})
it('applies settings even when ended or halted and halts on an invalid shape', () => {
  for (const vm of [
    Vm.start(options(program([end]))),
    Vm.start(options(program([node('bad', 'bad')]))),
  ]) {
    const status = vm.status
    vm.input({ kind: 'setting', name: 'speed', value: 3 })
    expect(vm.settings.speed).toBe(3)
    expect(vm.status).toBe(status)
  }
  for (const input of [
    { kind: 'setting', value: 1 },
    { kind: 'setting', name: 'x' },
    { kind: 'setting', name: 'x', value: 1, extra: 1 },
  ]) {
    const vm = Vm.start(setup())
    vm.input(input as Input)
    expect(vm.diagnostic?.code).toBe('HS6023')
  }
})
it('exposes frozen settings to every instruction and function context', () => {
  const seen: string[] = []
  const check = (ctx: import('../plugin/types').CommandReadContext, label: string) => {
    expect(ctx.settings).toEqual({ x: 2 })
    expect(Object.isFrozen(ctx.settings)).toBe(true)
    seen.push(label)
  }
  const opts = setup({
    ...parked,
    args: { x: { type: 'number', reactive: true } },
    run(ctx) {
      check(ctx, 'run')
      return ctx.park(null)
    },
    wake(ctx) {
      check(ctx, 'wake')
      return ctx.done()
    },
    mount(ctx) {
      check(ctx, 'mount')
    },
    prompt(ctx) {
      check(ctx, 'prompt')
      return { kind: 'x' }
    },
  })
  const first = opts.program.labels.start?.body[0]
  if (!first) throw new Error('missing node')
  first.args = { x: { expr: { call: 'setting', args: [] } } }
  opts.settings = { x: 2 }
  opts.functions = {
    setting: {
      minArgs: 0,
      call(ctx) {
        expect(ctx.settings.x).toBe(2)
        expect(Object.isFrozen(ctx.settings)).toBe(true)
        seen.push('function')
        return 2
      },
    },
  }
  const vm = Vm.start(opts)
  vm.prompt()
  vm.input({ kind: 'next' })
  vm.advance(0)
  expect(seen).toEqual(expect.arrayContaining(['run', 'wake', 'mount', 'prompt', 'function']))
})
it('notifies once per effective operation, routes UI and public emit alike and isolates sink errors', () => {
  let ctx!: MountContext
  const operations: VmOperation[] = []
  const vm = Vm.start({
    ...setup({
      ...parked,
      events: { click: {} },
      mount(c) {
        ctx = c
      },
    }),
    host: {
      operation(op) {
        operations.push(op)
        throw new Error('sink')
      },
    },
  })
  ctx.emit('click')
  vm.emit('i2', 'click')
  vm.advance(0)
  vm.input({ kind: 'next' })
  vm.advance(0)
  expect(vm.rollback()).toBe(true)
  expect(vm.rollforward()).toBe(true)
  vm.input({ kind: 'next' })
  vm.advance(0)
  const length = operations.length
  vm.input({ kind: 'ignored' })
  vm.advance(0)
  expect(vm.rollforward()).toBe(false)
  expect(operations).toHaveLength(length)
  vm.input({ kind: 'setting', name: 'x', value: 1 })
  expect(operations.map((o) => o.op)).toEqual([
    'input',
    'input',
    'advance',
    'input',
    'advance',
    'rollback',
    'rollforward',
    'input',
    'advance',
    'input',
  ])
  expect(operations[0]).toMatchObject({ tick: 0, input: { kind: 'event', target: 'i2' } })
  failure(() => vm.emit('i2', 'click'), 'HS6024')
  const logs: unknown[] = []
  const prod = Vm.start({ ...setup(), dev: false, host: { log: (e) => logs.push(e) } })
  prod.emit('gone', 'click')
  expect(logs).toMatchObject([{ kind: 'stale-context' }])
  const fresh = Vm.start({ ...setup(), host: { operation: (op) => operations.push(op) } })
  const before = operations.length
  fresh.input({ kind: 'bad', n: NaN })
  expect(operations).toHaveLength(before)
})

it("reports the lock holder's innermost park, delay or child wait and returns null when ended or halted", () => {
  const vm = Vm.start(setup()),
    state = vm.state
  expect(vm.waiting()).toEqual({
    fiber: 'f1',
    label: 'start',
    node: { id: 'one', op: 'p.say', src: { f: 0, s: 1, e: 2 } },
    wait: 'park',
  })
  expect(vm.state).toBe(state)
  const delay = Vm.start(options(program([node('delay', 'core.wait', { duration: lit(4) }), end])))
  expect(delay.waiting()).toMatchObject({
    node: { id: 'delay', op: 'core.wait', src: { f: 0, s: 1, e: 2 } },
    wait: 'delay',
  })
  let child!: Vm
  const seen: unknown[] = []
  child = Vm.start(
    options(
      program([node('body', 'p.body', {}, { body: [] }), end]),
      {
        'p.body': {
          body: 'script',
          run: (ctx) => ctx.park(null),
          wake(ctx, _data, signal) {
            if (signal.kind === 'childDone') return ctx.done()
            ctx.effect({}, { duration: 0 })
            return ctx.enterBody()
          },
        },
      },
      {
        host: {
          effect() {
            const before = child.state
            seen.push(child.waiting())
            expect(child.state).toBe(before)
          },
        },
      },
    ),
  )
  child.input({ kind: 'enter' })
  child.advance(0)
  expect(seen).toEqual([
    {
      fiber: 'f1',
      label: 'start',
      node: { id: 'body', op: 'p.body', src: { f: 0, s: 1, e: 2 } },
      wait: 'child',
    },
  ])
  expect(child.waiting()).toBeNull()
  expect(Vm.start(options(program([node('bad', 'bad')]))).waiting()).toBeNull()
})

it('routes public emit outward along the active chain and rejects stale epochs and instances that are not waiting', () => {
  const opts = options(
    program([node('parent', 'p.parent', {}, { body: [node('inner', 'p.say')] }), end]),
    {
      'p.parent': { body: 'script', events: { click: {} }, run: (ctx) => ctx.enterBody() },
      'p.say': parked,
    },
  )
  const operations: VmOperation[] = []
  const vm = Vm.start({ ...opts, host: { operation: (op) => operations.push(op) } })
  const site = vm.prompt()
  if (!site) throw new Error('missing prompt')
  expect(vm.emit(site.instance, 'click')).toEqual({
    kind: 'event',
    target: 'i2',
    name: 'click',
    args: [],
  })
  expect(operations[0]).toMatchObject({
    op: 'input',
    input: { kind: 'event', target: 'i2', name: 'click' },
  })
  const save = JSON.parse(JSON.stringify(vm.save()))
  save.state.fibers[0].epoch = save.state.epoch + 1
  const stale = loadVm(opts, save)
  failure(() => stale.emit(site.instance, 'click'), 'HS6024')
  const logs: unknown[] = []
  const prod = loadVm({ ...opts, dev: false, host: { log: (e) => logs.push(e) } }, save)
  expect(prod.emit(site.instance, 'click')).toBeUndefined()
  expect(logs).toMatchObject([{ kind: 'stale-context' }])
  expect(vm.state.queue).toHaveLength(1)
})

it('character tables are deeply readonly in every context, and default to empty', () => {
  const table = { hina: { name: 'Hina', groups: { face: ['smile'] } } }
  const seen: string[] = []
  const check = (ctx: Pick<MountContext, 'characters'>, label: string) => {
    expect(ctx.characters).toBe(table)
    expect(ctx.characters).toEqual({ hina: { name: 'Hina', groups: { face: ['smile'] } } })
    expect(Object.isFrozen(ctx.characters.hina?.groups.face)).toBe(true)
    seen.push(label)
  }
  const opts = setup({
    ...parked,
    args: { x: { type: 'number', reactive: true } },
    run(ctx) {
      check(ctx, 'run')
      return ctx.park(null)
    },
    wake(ctx) {
      check(ctx, 'wake')
      return ctx.done()
    },
    mount(ctx) {
      check(ctx, 'mount')
    },
    prompt(ctx) {
      check(ctx, 'prompt')
      return { kind: 'x' }
    },
  })
  opts.characters = table
  opts.functions = {
    character: {
      minArgs: 0,
      call(ctx) {
        check(ctx, 'function')
        return 1
      },
    },
  }
  const first = opts.program.labels.start?.body[0]
  if (!first) throw new Error('missing node')
  first.args = { x: { expr: { call: 'character', args: [] } } }
  const vm = Vm.start(opts)
  expect(Object.isFrozen(table)).toBe(true)
  expect(() => table.hina.groups.face.push('sad')).toThrow(TypeError)
  vm.prompt()
  vm.input({ kind: 'next' })
  vm.advance(0)
  expect(seen).toEqual(expect.arrayContaining(['run', 'wake', 'mount', 'prompt', 'function']))
  Vm.start(
    setup({
      run(ctx) {
        expect(ctx.characters).toEqual({})
        return ctx.done()
      },
    }),
  )
})
