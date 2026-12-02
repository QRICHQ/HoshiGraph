import { expect, it } from 'vitest'
import type { CommandContext, CommandDefinition, Outcome } from '../plugin/types'
import type { SaveData } from './save'
import type { JsonObject } from './state'
import { end, fixture, lit, loadVm, node, options, program, stubs } from './test-support'
import { Vm } from './vm'

function complete(vm: Vm, choices: number[] = []): void {
  let index = 0
  for (let step = 0; vm.status === 'running' && step < 300; step++) {
    const act = vm.state.fibers[0]?.frames.at(-1)?.path.at(-1)
    if (act?.wait?.kind === 'delay') {
      vm.advance(10_000)
      continue
    }
    vm.input({ kind: 'action', name: 'advance' })
    vm.advance(0)
    if (vm.state.fibers[0]?.frames.at(-1)?.path.at(-1)?.instance === act?.instance) {
      vm.input({ kind: 'choice', index: choices[index++] ?? 0 })
      vm.advance(0)
    }
  }
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.status).toBe('ended')
}
it.each([
  ['good', [0, 0, 0, 0]],
  ['normal', [1, 1, 0, 0]],
  ['bad', [1, 0, 1, 1]],
] as const)(
  'reaches the %s ending in fixture 01 through input and records persistent state',
  (ending, choices) => {
    const plugin = stubs()
    const vm = Vm.start(options(fixture(), plugin.commands))
    complete(vm, [...choices])
    expect(vm.persistent.vars.endings).toEqual({ [ending]: true })
  },
)
it('resumes identically after a JSON save and load at each park without repeating run', () => {
  const ir = fixture()
  const plugin = stubs()
  const opts = options(ir, plugin.commands)
  const vm = Vm.start(opts)
  const checkpoints: { snapshot: SaveData; offset: number }[] = []
  const inputs: { kind: string; [key: string]: import('@hoshigraph/script').JsonValue }[] = []
  let choice = 0
  for (let step = 0; vm.status === 'running' && step < 200; step++) {
    checkpoints.push({ snapshot: JSON.parse(JSON.stringify(vm.save())), offset: inputs.length })
    const act = vm.state.fibers[0]?.frames.at(-1)?.path.at(-1)
    const input = { kind: 'action', name: 'advance' }
    inputs.push(input)
    vm.input(input)
    vm.advance(0)
    if (vm.state.fibers[0]?.frames.at(-1)?.path.at(-1)?.instance === act?.instance) {
      const select = { kind: 'choice', index: [0, 0, 0, 0][choice++] ?? 0 }
      inputs.push(select)
      vm.input(select)
      vm.advance(0)
    }
  }
  expect(vm.status).toBe('ended')
  for (const point of checkpoints) {
    const before = { ...plugin.runs }
    const mounts = plugin.mounts.length
    const resumed = loadVm(opts, point.snapshot)
    expect(plugin.runs).toEqual(before)
    const waiting = point.snapshot.state.fibers
      .flatMap((f) => f.frames.flatMap((fr) => fr.path))
      .filter((a) => a.instance && (a.wait?.kind === 'park' || a.wait?.kind === 'child')).length
    expect(plugin.mounts.length - mounts).toBe(waiting)
    for (const input of inputs.slice(point.offset)) {
      resumed.input(input)
      resumed.advance(0)
    }
    expect(resumed.snapshot()).toEqual(vm.snapshot())
  }
})
it('produces identical snapshots including ids for the same seed and input', () => {
  const opts = options(fixture(), stubs().commands)
  const a = Vm.start(opts)
  const b = Vm.start(opts)
  complete(a)
  complete(b)
  expect(a.snapshot()).toEqual(b.snapshot())
})
it('saves random non-text arguments, recomputes text and reactive arguments and omits defaults', () => {
  const observed: unknown[] = []
  const commands: Record<string, CommandDefinition> = {
    'p.cmd': {
      args: {
        roll: { type: 'number' },
        text: { type: 'text' },
        live: { type: 'number', reactive: true },
        defaulted: { type: 'number', default: 9 },
      },
      run: (c) => c.park(null),
      mount(c) {
        observed.push(c.args)
      },
      wake(c) {
        c.update('vars', (v) => {
          v.n = 2
        })
        return c.park(null)
      },
    },
  }
  const ir = program(
    [
      node('cmd', 'p.cmd', {
        roll: { expr: { call: 'randint', args: [{ lit: 1 }, { lit: 10 }] } },
        text: { text: [{ expr: { var: 'n', scope: 'state' } }] },
        live: { expr: { var: 'n', scope: 'state' }, reactive: true },
      }),
      end,
    ],
    { n: 1 },
  )
  const opts = options(ir, commands)
  const vm = Vm.start(opts)
  const saved = vm.snapshot().state.fibers[0]?.frames[0]?.path[0]?.args
  expect(Object.keys(saved ?? {})).toEqual(['roll'])
  vm.input({ kind: 'test' })
  vm.advance(0)
  const resumed = loadVm(opts, JSON.parse(JSON.stringify(vm.save())))
  expect(resumed.state.rng.counter).toBe(1)
  expect(observed).toEqual([
    { roll: saved?.roll, text: [{ text: '1' }], live: 1, defaulted: 9 },
    { roll: saved?.roll, text: [{ text: '2' }], live: 2, defaulted: 9 },
  ])
})
it('rolls back variables, slices and the random cursor when run throws and retries the failed node on restore', () => {
  let fail = true
  const cmd: CommandDefinition = {
    run(c) {
      c.update('vars', (v) => {
        v.n = 9
      })
      c.update('slice', () => ({ n: 9 }))
      c.random.next()
      if (fail) throw Error('boom')
      return c.done()
    },
  }
  const opts = options(
    program([node('bad', 'p.cmd'), end], { n: 0 }),
    { 'p.cmd': cmd },
    { slices: { slice: { initial: { n: 0 } } } },
  )
  const vm = Vm.start(opts)
  expect(vm.diagnostic).toMatchObject({ code: 'HS6021', node: 'bad', src: { f: 0, s: 1, e: 2 } })
  expect(vm.state.vars).toEqual({ n: 0 })
  expect(vm.state.slices).toEqual({ slice: { n: 0 } })
  expect(vm.state.rng.counter).toBe(0)
  expect(vm.state.fibers[0]?.frames[0]?.path[0]?.wait).toBeUndefined()
  const before = vm.snapshot()
  vm.input({ kind: 'x' })
  vm.advance(1)
  expect(vm.snapshot()).toBe(before)
  fail = false
  const resumed = loadVm(opts, JSON.parse(JSON.stringify(vm.save())))
  expect(resumed.status).toBe('ended')
  expect(resumed.state.vars.n).toBe(9)
  expect(resumed.state.rng.counter).toBe(1)
})
it('preserves the park and unconsumed input when wake throws so restore can retry', () => {
  let fail = true
  const opts = options(program([node('park', 'p.cmd'), end]), {
    'p.cmd': {
      run: (c) => c.park({ n: 1 }),
      wake(c) {
        c.update('vars', (v) => {
          v.n = 1
        })
        if (fail) throw Error('wake')
        return c.done()
      },
    },
  })
  const vm = Vm.start(opts)
  vm.input({ kind: 'x' })
  const before = vm.snapshot()
  vm.advance(0)
  expect(vm.status).toBe('halted')
  expect(vm.snapshot()).toBe(before)
  fail = false
  const restored = loadVm(opts, vm.save())
  restored.advance(0)
  expect(restored.status).toBe('ended')
})
// biome-ignore lint/suspicious/noThenProperty: Deliberately tests a thenable callback return.
it.each([undefined, null, Promise.resolve(null), { then() {} }, { kind: 'done', value: null }])(
  'validates lifecycle return value %j in case %#',
  (result) => {
    const vm = Vm.start(
      options(program([node('cmd', 'p.cmd'), end]), {
        'p.cmd': { run: () => result as Outcome | undefined },
      }),
    )
    expect(vm.status).toBe(result === undefined ? 'ended' : 'halted')
    if (result !== undefined)
      expect(vm.diagnostic?.code).toBe(result && 'then' in result ? 'HS6033' : 'HS6022')
  },
)
it('rejects an outcome reused from another callback', () => {
  let result: Outcome
  const vm = Vm.start(
    options(program([node('a', 'p.cmd'), node('b', 'p.cmd'), end]), {
      'p.cmd': {
        run(c) {
          if (!result) result = c.done()
          return result
        },
      },
    }),
  )
  expect(vm.diagnostic?.code).toBe('HS6022')
  expect(vm.diagnostic?.node).toBe('b')
})
it.each([
  (c: CommandContext) => c.park(undefined as never),
  (c: CommandContext) => c.enterItem('missing'),
  (c: CommandContext) => c.enterBody(),
])('rejects unserializable park data and missing child containers in case %#', (run) => {
  const vm = Vm.start(options(program([node('a', 'p.cmd'), end]), { 'p.cmd': { run } }))
  expect(vm.status).toBe('halted')
})
it('skips plugin nodes with a false if condition without allocating an instance', () => {
  const vm = Vm.start(
    options(
      program([node('a', 'missing', {}, { mods: [{ name: 'if', arg: { lit: false } }] }), end]),
      {
        missing: {
          run() {
            throw Error('must skip')
          },
        },
      },
    ),
  )
  expect(vm.status).toBe('ended')
  expect(vm.state.seq).toBe(1)
})
it.each([true, false])(
  'rejects updates from stale ctx and logs as configured with dev=%s',
  (dev) => {
    let captured: CommandContext | undefined
    const logs: unknown[] = []
    const vm = Vm.start(
      options(
        program([node('a', 'p.cmd'), end]),
        {
          'p.cmd': {
            run(c) {
              captured = c
              return c.done()
            },
          },
        },
        { dev, host: { log: (e) => logs.push(e) } },
      ),
    )
    const write = (): void =>
      captured?.update('vars', (v) => {
        v.bad = true
      })
    if (dev) expect(write).toThrow('Context is no longer active')
    else {
      write()
      expect(logs).toHaveLength(1)
    }
    expect(vm.state.vars.bad).toBeUndefined()
  },
)
it('prevents writes through values read in development and leaves production state unfrozen', () => {
  const cmds = {
    'p.cmd': {
      run(c: CommandContext) {
        ;(c.vars as JsonObject).x = 1
        return c.done()
      },
    },
  }
  const vm = Vm.start(options(program([node('a', 'p.cmd'), end]), cmds))
  expect(vm.status).toBe('halted')
  expect(vm.state.vars).toEqual({})
  const prod = Vm.start(options(program([end]), {}, { dev: false }))
  expect(Object.isFrozen(prod.state)).toBe(false)
  expect(Object.isFrozen(vm.state)).toBe(true)
})
it('rejects update during mount, keeps the committed park and continues after remount on restore', () => {
  let fail = true
  let mounts = 0
  let runs = 0
  const opts = options(program([node('a', 'p.cmd'), end], { x: 0 }), {
    'p.cmd': {
      run(c) {
        runs++
        c.update('vars', (v) => {
          v.x = 1
        })
        return c.park(null)
      },
      mount(c) {
        mounts++
        if (fail) (c as unknown as CommandContext).update('vars', () => {})
      },
      wake: (c) => c.done(),
    },
  })
  const vm = Vm.start(opts)
  expect(vm.status).toBe('halted')
  expect(vm.diagnostic).toMatchObject({ code: 'HS6025', params: { callback: 'mount' }, node: 'a' })
  expect(vm.state.vars.x).toBe(1)
  expect(vm.state.fibers[0]?.frames[0]?.path[0]?.wait).toEqual({ kind: 'park', data: null })
  fail = false
  const restored = loadVm(opts, JSON.parse(JSON.stringify(vm.save())))
  expect(mounts).toBe(2)
  expect(runs).toBe(1)
  restored.input({ kind: 'x' })
  restored.advance(0)
  expect(restored.status).toBe('ended')
})
it.each([1, 7, 100])('halts a self-jump at the custom step limit %i', (stepLimit) => {
  const vm = Vm.start(
    options(program([node('jump', 'core.jump', { target: lit('start') })]), {}, { stepLimit }),
  )
  expect(vm.diagnostic).toMatchObject({
    code: 'HS6026',
    node: 'jump',
    params: { limit: stepLimit },
  })
})
it('reports HS6 for an unknown entry or an unknown instruction reached during execution', () => {
  expect(Vm.start(options(program([end]), {}, { entry: 'missing' })).diagnostic?.code).toBe(
    'HS6018',
  )
  expect(Vm.start(options(program([node('x', 'p.missing'), end]))).diagnostic?.code).toBe('HS6019')
})
it('reports an error on return from the bottom frame', () => {
  expect(Vm.start(options(program([node('x', 'p.done')]), { 'p.done': {} })).diagnostic?.code).toBe(
    'HS6030',
  )
})
it('rejects non-JSON snapshot data', () => {
  const opts = options(program([end]))
  expect(() => Vm.load(opts, { state: { bad: () => {} } } as unknown as SaveData)).toThrow(
    expect.objectContaining({ code: 'HS6039', params: { path: '/' } }),
  )
})
it.each(['mount', 'unmount', 'cancel'] as const)('rejects a Promise returned by %s', (callback) => {
  const def: CommandDefinition = {
    body: 'script',
    run: (c) => c.enterBody(),
    [callback]: () => Promise.resolve(),
  }
  const ir = program(
    [node('p', 'p.cmd', {}, { body: [node('jump', 'core.jump', { target: lit('done') })] }), end],
    {},
    { done: { name: 'done', params: [], src: end.src, body: [end] } },
  )
  const vm = Vm.start(options(ir, { 'p.cmd': def }))
  expect(vm.diagnostic?.code).toBe('HS6033')
  expect(vm.status).toBe('halted')
})
it('restricts registered functions by effect and shares their random stream with built-ins', () => {
  let captured: import('../plugin/types').FunctionContext | undefined
  const p = program([
    node('p', 'p.cmd', {
      a: { expr: { call: 'draw', args: [] } },
      b: { expr: { call: 'random', args: [] } },
    }),
    end,
  ])
  const opts = options(
    p,
    { 'p.cmd': { run: (c) => c.park(c.args as JsonObject) } },
    {
      functions: {
        draw: {
          minArgs: 0,
          effect: 'random',
          call(c) {
            captured = c
            return c.random.next()
          },
        },
      },
    },
  )
  const vm = Vm.start(opts)
  expect(vm.state.rng.counter).toBe(2)
  expect(() => captured?.random.next()).toThrow('Context is no longer active')
  const denied = Vm.start({
    ...opts,
    functions: {
      draw: {
        minArgs: 0,
        effect: 'read',
        call(c) {
          c.update('vars', (v) => {
            v.bad = 1
          })
          return 1
        },
      },
    },
  })
  expect(denied.diagnostic?.code).toBe('HS6025')
  expect(denied.state.vars.bad).toBeUndefined()
})
it('immediately delivers childDone for an empty block body without triggering its handlers', () => {
  let woke = 0
  const vm = Vm.start(
    options(
      program([
        node(
          'p',
          'p.cmd',
          {},
          {
            body: [],
            handlers: [
              {
                id: 'h',
                event: 'timeout',
                args: [],
                body: [node('unknown', 'p.missing')],
                src: end.src,
              },
            ],
          },
        ),
        end,
      ]),
      {
        'p.cmd': {
          body: 'script',
          run: (c) => c.enterBody(),
          wake(c, _d, signal) {
            expect(signal.kind).toBe('childDone')
            woke++
            return c.done()
          },
        },
      },
    ),
  )
  expect(vm.status).toBe('ended')
  expect(woke).toBe(1)
})
it('mounts waiting plugins across restored call frames from bottom to top and outside in', () => {
  const mounted: string[] = []
  const commands: Record<string, CommandDefinition> = {
    'p.outer': {
      body: 'script',
      run: (c) => c.enterBody(),
      mount() {
        mounted.push('outer')
      },
    },
    'p.inner': {
      body: 'script',
      run: (c) => c.enterBody(),
      mount() {
        mounted.push('inner')
      },
    },
    'p.leaf': {
      run: (c) => c.park(null),
      mount() {
        mounted.push('leaf')
      },
    },
  }
  const ir = program(
    [
      node('outer', 'p.outer', {}, { body: [node('call', 'core.call', { target: lit('sub') })] }),
      end,
    ],
    {},
    {
      sub: {
        name: 'sub',
        params: [],
        src: end.src,
        body: [node('inner', 'p.inner', {}, { body: [node('leaf', 'p.leaf')] })],
      },
    },
  )
  const opts = options(ir, commands)
  const vm = Vm.start(opts)
  expect(mounted).toEqual(['outer', 'inner', 'leaf'])
  mounted.length = 0
  const resumed = loadVm(opts, JSON.parse(JSON.stringify(vm.save())))
  expect(resumed.diagnostic).toBeUndefined()
  expect(mounted).toEqual(['outer', 'inner', 'leaf'])
  expect(resumed.snapshot()).toEqual(vm.snapshot())
})

it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, '10', false])(
  'throws RangeError synchronously when stepLimit is not a positive safe integer for %s',
  (stepLimit) => {
    let calls = 0
    const opts = options(program([node('park', 'p.cmd'), end]), {
      'p.cmd': {
        run(c) {
          calls++
          return c.park(null)
        },
        mount() {
          calls++
        },
      },
    })
    const snapshot = Vm.start(opts).save()
    calls = 0
    expect(() => Vm.start({ ...opts, stepLimit: stepLimit as number })).toThrow(RangeError)
    expect(() => loadVm({ ...opts, stepLimit: stepLimit as number }, snapshot)).toThrow(RangeError)
    expect(calls).toBe(0)
  },
)
it.each([undefined, 1, Number.MAX_SAFE_INTEGER])(
  'starts and restores with valid stepLimit %s',
  (stepLimit) => {
    const opts = options(
      program([node('park', 'p.cmd'), end]),
      { 'p.cmd': { run: (c) => c.park(null) } },
      { stepLimit },
    )
    const vm = Vm.start(opts)
    expect(vm.status).toBe('running')
    expect(loadVm(opts, vm.save()).status).toBe('running')
  },
)
it.each(['run', 'wake'] as const)(
  'reports HS6033 and rolls back when %s returns a Promise or thenable',
  (callback) => {
    const returns = [
      () => Promise.resolve(null),
      () => Promise.reject(Error('async failure')),
      () => ({
        // biome-ignore lint/suspicious/noThenProperty: Intentionally invalid synchronous lifecycle result.
        then(resolve: (value: null) => void) {
          resolve(null)
        },
      }),
    ]
    for (const result of returns) {
      const invalid = (c: CommandContext): Outcome => {
        c.update('vars', (vars) => {
          vars.changed = true
        })
        return result() as unknown as Outcome
      }
      const opts = options(program([node('park', 'p.cmd'), end]), {
        'p.cmd': { run: callback === 'run' ? invalid : (c) => c.park(null), wake: invalid },
      })
      const vm = Vm.start(opts)
      if (callback === 'wake') {
        vm.input({ kind: 'go' })
        vm.advance(0)
      }
      expect(vm.status).toBe('halted')
      expect(vm.diagnostic).toMatchObject({ code: 'HS6033', params: { callback } })
      expect(vm.state.vars).toEqual({})
    }
  },
)
it('reports HS6033 when a registered function returns a Promise', () => {
  const vm = Vm.start(
    options(
      program([node('call', 'core.set', { value: { expr: { call: 'asyncFn', args: [] } } }), end]),
      {},
      {
        functions: { asyncFn: { minArgs: 0, call: () => Promise.resolve(null) } },
      },
    ),
  )
  expect(vm.diagnostic).toMatchObject({ code: 'HS6033', params: { callback: 'function' } })
})

it('restores named counters on load and rolls back failed draws, including newly created streams', () => {
  let stale: (() => number) | undefined
  const opts = options(program([node('draw', 'p.draw'), end]), {
    'p.draw': {
      foreground: true,
      run(ctx) {
        const stream = ctx.random.stream('vn.vary')
        stale = stream.next
        return ctx.park(stream.next())
      },
      wake(ctx, _data, signal) {
        const value = ctx.random.stream('vn.vary').next()
        if (signal.kind === 'input' && signal.input.kind === 'fail') {
          ctx.random.stream('vn.extra').next()
          throw Error('discard')
        }
        return ctx.park(value)
      },
    },
  })
  const vm = Vm.start(opts)
  expect(vm.state.rng).toEqual({ seed: 42, counter: 0, streams: { 'vn.vary': 1 } })
  expect(stale).toThrow('Context is no longer active')
  const restored = loadVm(opts, vm.save())
  for (const game of [vm, restored]) {
    game.input({ kind: 'next' })
    game.advance(0)
    expect(game.state.rng.streams).toEqual({ 'vn.vary': 2 })
  }
  expect(restored.save()).toEqual(vm.save())
  vm.input({ kind: 'fail' })
  vm.advance(0)
  expect(vm.status).toBe('halted')
  expect(vm.state.rng.streams).toEqual({ 'vn.vary': 2 })
})
