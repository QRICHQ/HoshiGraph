import type { IRHandler, IRNode, JsonValue } from '@hoshigraph/script'
import { expect, it } from 'vitest'
import { RuntimeError } from '../diagnostics'
import type { CommandDefinition, MountContext } from '../plugin/types'
import type { VmLogEntry } from './state'
import { end, lit, loadVm, node, options, program, set } from './test-support'
import { Vm } from './vm'

function handler(
  id: string,
  args: IRHandler['args'] = [],
  body: IRNode[] = [],
  mods?: IRHandler['mods'],
): IRHandler {
  return { id, event: 'use', args, body, mods, src: end.src }
}
function target(vm: Vm, name = 'block'): string {
  const act = vm.state.fibers
    .flatMap((f) => f.frames.flatMap((fr) => fr.path))
    .find((a) => a.node === name && a.instance)
  expect(act?.instance).toBeDefined()
  return act?.instance as string
}
function emit(vm: Vm, args: JsonValue[] = [], name = 'block'): void {
  vm.input({ kind: 'event', target: target(vm, name), name: 'use', args })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
}
const say: CommandDefinition = { foreground: true, run: (c) => c.park(null), wake: (c) => c.done() }

it('preserves the bronze key argument and park data through JSON restore and passes both to handled for an inline wildcard event', () => {
  const seen: unknown[] = []
  const opts = options(
    program([
      node(
        'block',
        'p.block',
        {},
        { handlers: [handler('h', [{ wildcard: true }], [node('say', 'p.say')])] },
      ),
      end,
    ]),
    {
      'p.block': {
        events: { use: { args: [{ type: 'any' }] } },
        run: (c) => c.park({ saved: 7 }, { wakeAfter: 30 }),
        wake(c, data, signal) {
          seen.push([data, signal])
          return c.done()
        },
      },
      'p.say': say,
    },
  )
  const vm = Vm.start(opts)
  emit(vm, ['铜钥匙'])
  const wait = vm.state.fibers[0]?.frames[0]?.path[0]?.wait
  expect(wait).toEqual({
    kind: 'child',
    slot: { handler: 'h' },
    data: { saved: 7 },
    event: { target: target(vm), name: 'use', args: ['铜钥匙'] },
  })
  expect(vm.state.timers).toEqual([])
  const resumed = loadVm(opts, JSON.parse(JSON.stringify(vm.save())))
  expect(resumed.snapshot()).toEqual(vm.snapshot())
  resumed.input({ kind: 'advance' })
  resumed.advance(0)
  expect(resumed.status).toBe('ended')
  expect(seen).toEqual([
    [{ saved: 7 }, { kind: 'handled', event: 'use', args: ['铜钥匙'], handler: 'h' }],
  ])
})

it('orders matches by specific arguments, unspent once handlers and source order using structural equality', () => {
  const seen: string[] = []
  const handlers = [
    handler('wild', [{ wildcard: true }], [], [{ name: 'once' }]),
    handler('normal', [lit({ key: ['铜'] })]),
    handler('once', [lit({ key: ['铜'] })], [], [{ name: 'once' }]),
    handler('later', [lit({ key: ['铜'] })]),
  ]
  const vm = Vm.start(
    options(program([node('block', 'p.block', {}, { handlers }), end]), {
      'p.block': {
        run: (c) => c.park(null),
        wake(c, d, s) {
          if (s.kind === 'handled') seen.push(s.handler)
          return c.park(d)
        },
      },
    }),
  )
  emit(vm, [{ key: ['铜'] }])
  emit(vm, [{ key: ['铜'] }])
  emit(vm, ['other'])
  expect(seen).toEqual(['once', 'normal', 'wild'])
  expect(vm.state.blocks.once?.once).toBe(true)
})

it('evaluates if read-only against target frame locals at delivery and refreshes handlers in IR order for each callback', () => {
  const views: unknown[] = []
  const h = handler(
    'once',
    [{ expr: { var: 'key', scope: 'local' } }],
    [],
    [{ name: 'once' }, { name: 'if', arg: { var: 'allow', scope: 'state' } }],
  )
  const block = node('block', 'p.block', {}, { handlers: [h] })
  const vm = Vm.start(
    options(
      program(
        [node('call', 'core.call', { target: lit('sub'), args: { list: [lit('铜钥匙')] } }), end],
        { allow: false },
        {
          sub: { name: 'sub', params: ['key'], body: [block], src: end.src },
        },
      ),
      {
        'p.block': {
          run(c) {
            views.push(c.handlers)
            return c.park(null)
          },
          wake(c, d, s) {
            views.push(c.handlers)
            if (s.kind === 'input') {
              c.update('vars', (v) => {
                v.allow = true
              })
              c.emit('use', '铜钥匙')
            }
            return c.park(d)
          },
          events: { use: { args: [{ type: 'any' }] } },
        },
      },
    ),
  )
  vm.input({ kind: 'enable' })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
  expect(views).toEqual([
    [{ id: 'once', event: 'use', args: ['铜钥匙'], available: false }],
    [{ id: 'once', event: 'use', args: ['铜钥匙'], available: false }],
    [{ id: 'once', event: 'use', args: ['铜钥匙'], available: false }],
  ])
  expect(vm.state.blocks.once?.once).toBe(true)
})

it('logs unmatched events without waking and records dropped-event for a dead target', () => {
  const logs: VmLogEntry[] = []
  let wakes = 0
  const vm = Vm.start(
    options(
      program([node('block', 'p.block', {}, { handlers: [handler('h', [lit('yes')])] }), end]),
      {
        'p.block': {
          run: (c) => c.park(null),
          wake(c) {
            wakes++
            return c.park(null)
          },
        },
      },
      { host: { log: (e) => logs.push(e) } },
    ),
  )
  emit(vm, ['no'])
  vm.input({ kind: 'event', target: 'dead', name: 'use', args: [] })
  vm.advance(0)
  expect(wakes).toBe(0)
  expect(logs.map((e) => e.kind)).toEqual(['unhandled-event', 'dropped-event'])
})

it("preserves the order of two events queued while an event handler runs and keeps each nested handler's event", () => {
  const seen: unknown[] = []
  const inner = node(
    'inner',
    'p.block',
    {},
    { handlers: [handler('inner-h', [{ wildcard: true }], [node('inner-say', 'p.say')])] },
  )
  const outer = node(
    'block',
    'p.block',
    {},
    { handlers: [handler('outer-h', [{ wildcard: true }], [inner])] },
  )
  const vm = Vm.start(
    options(program([outer, end]), {
      'p.say': say,
      'p.block': {
        run: (c) => c.park(null),
        wake(c, d, s) {
          if (s.kind === 'handled') seen.push(s.args)
          return s.kind === 'handled' && s.handler === 'inner-h' ? c.done() : c.park(d)
        },
      },
    }),
  )
  emit(vm, ['first'])
  emit(vm, ['second'])
  emit(vm, ['third'])
  expect(vm.state.queue).toHaveLength(2)
  emit(vm, ['inner'], 'inner')
  const path = vm.state.fibers[0]?.frames[0]?.path
  expect(
    path?.slice(0, 2).map((a) => (a.wait?.kind === 'child' ? a.wait.event?.args : null)),
  ).toEqual([['first'], ['inner']])
  vm.input({ kind: 'advance' })
  vm.advance(0)
  expect(seen).toEqual([['inner'], ['first']])
  expect(vm.state.queue).toHaveLength(1)
  emit(vm, ['inner2'], 'inner')
  vm.input({ kind: 'advance' })
  vm.advance(0)
  emit(vm, ['inner3'], 'inner')
  vm.input({ kind: 'advance' })
  vm.advance(0)
  expect(seen).toEqual([['inner'], ['first'], ['inner2'], ['second'], ['inner3'], ['third']])
})

it('cancels intervening instances across call frames for an inline event, preserves data and keeps the interrupt target mounted', () => {
  const trace: string[] = []
  const block = node(
    'block',
    'p.block',
    {},
    {
      body: [node('call', 'core.call', { target: lit('sub') })],
      handlers: [handler('h', [], [], [{ name: 'interrupt' }])],
    },
  )
  const vm = Vm.start(
    options(
      program(
        [block, end],
        {},
        {
          sub: {
            name: 'sub',
            params: [],
            body: [node('wrapper', 'p.wrapper', {}, { body: [node('leaf', 'p.leaf')] })],
            src: end.src,
          },
        },
      ),
      {
        'p.block': {
          body: 'script',
          run: (c) => c.enterBody({ data: 'kept' }),
          mount() {
            trace.push('mount')
          },
          wake(c, d, s) {
            expect(d).toEqual({ data: 'kept' })
            expect(s.kind).toBe('handled')
            return c.done()
          },
          cancel() {
            trace.push('bad')
          },
        },
        'p.wrapper': {
          run: (c) => c.enterBody(),
          cancel(_c, _d, r) {
            trace.push(`wrapper:${r}`)
          },
          unmount() {
            trace.push('unmount:wrapper')
          },
        },
        'p.leaf': {
          foreground: true,
          run: (c) => c.park(null),
          cancel(_c, _d, r) {
            trace.push(`leaf:${r}`)
          },
          unmount() {
            trace.push('unmount:leaf')
          },
        },
      },
    ),
  )
  emit(vm)
  expect(vm.status).toBe('ended')
  expect(trace).toEqual(['mount', 'leaf:event', 'wrapper:event', 'unmount:leaf', 'unmount:wrapper'])
})

it('routes emit to the nearest declaring instance across call frames and discards the event on transaction failure', () => {
  let fail = true
  const leaf: CommandDefinition = {
    run(c) {
      c.emit('use', '铜钥匙')
      if (fail) throw Error('rollback')
      return c.park(null)
    },
  }
  const opts = options(
    program(
      [
        node(
          'block',
          'p.block',
          {},
          {
            body: [node('call', 'core.call', { target: lit('sub') })],
            handlers: [handler('h', [{ wildcard: true }])],
          },
        ),
        end,
      ],
      {},
      {
        sub: { name: 'sub', params: [], body: [node('leaf', 'p.leaf')], src: end.src },
      },
    ),
    {
      'p.block': {
        body: 'script',
        events: { use: { args: [{ type: 'any' }] } },
        run: (c) => c.enterBody(),
        wake: (c) => c.done(),
      },
      'p.leaf': leaf,
    },
  )
  const bad = Vm.start(opts)
  expect(bad.diagnostic?.code).toBe('HS6021')
  expect(bad.state.queue).toEqual([])
  fail = false
  const vm = loadVm(opts, bad.save())
  expect(vm.state.queue[0]).toMatchObject({
    event: { target: target(vm), name: 'use', args: ['铜钥匙'] },
  })
  vm.advance(0)
  expect(vm.status).toBe('ended')
})

it.each([
  ['absent', [], 'HS6035'],
  ['use', [], 'HS6036'],
  ['use', [undefined], 'HS6023'],
] as const)('rejects emit of %s with arguments %j and reports %s', (name, args, code) => {
  const vm = Vm.start(
    options(program([node('block', 'p.block'), end]), {
      'p.block': {
        events: { use: { args: [{ type: 'any' }] } },
        run(c) {
          c.emit(name, ...(args as unknown as JsonValue[]))
          return c.park(null)
        },
      },
    }),
  )
  expect(vm.diagnostic?.code).toBe(code)
  expect(vm.state.queue).toEqual([])
})

it.each([true, false])(
  'routes UI emit as input and keeps the VM running for stale emits, undeclared events and invalid arguments with dev=%s',
  (dev) => {
    let ctx: MountContext | undefined
    const logs: VmLogEntry[] = []
    const opts = options(
      program([
        node('block', 'p.block', {}, { handlers: [handler('h')] }),
        node('stay', 'p.say'),
        end,
      ]),
      {
        'p.block': {
          events: { use: {} },
          run: (c) => c.park(null),
          wake: (c) => c.done(),
          mount(c) {
            ctx = c
          },
        },
        'p.say': say,
      },
      { dev, host: { log: (e) => logs.push(e) } },
    )
    const vm = Vm.start(opts)
    const before = vm.snapshot()
    for (const fn of [() => ctx?.emit('absent'), () => ctx?.emit('use', 1)]) {
      if (dev) expect(fn).toThrow(RuntimeError)
      else fn()
      expect(vm.snapshot()).toBe(before)
      expect(vm.status).toBe('running')
    }
    ctx?.emit('use')
    expect(vm.state.queue[0]).toMatchObject({
      input: { kind: 'event', target: target(vm), name: 'use', args: [] },
    })
    vm.advance(0)
    const after = vm.snapshot()
    if (dev) expect(() => ctx?.emit('use')).toThrow(expect.objectContaining({ code: 'HS6024' }))
    else ctx?.emit('use')
    expect(vm.snapshot()).toBe(after)
    expect(vm.status).toBe('running')
    if (!dev)
      expect(logs.map((e) => e.kind)).toEqual(['stale-context', 'stale-context', 'stale-context'])
  },
)

it.each(['mount', 'unmount'] as const)(
  'reports HS6025 for emit during %s and preserves committed state',
  (phase) => {
    const def: CommandDefinition = {
      events: { use: {} },
      run: (c) => c.park(null),
      wake: (c) => c.done(),
      [phase](c: MountContext) {
        c.emit('use')
      },
    }
    const vm = Vm.start(options(program([node('block', 'p.block'), end]), { 'p.block': def }))
    if (phase === 'unmount') {
      vm.input({ kind: 'go' })
      vm.advance(0)
    }
    expect(vm.diagnostic?.code).toBe('HS6025')
    expect(vm.state.queue).toEqual([])
  },
)

it.each(['run', 'wake', 'cancel', 'mount', 'unmount', 'effect', 'log', 'function'] as const)(
  'throws HS6034 for reentrant input/advance during %s without changing state',
  (phase) => {
    let vm: Vm
    let calls = 0
    const reenter = (): void => {
      if (!vm) return
      const snapshot = vm.snapshot()
      expect(() => vm.input({ kind: 'bad' })).toThrow(expect.objectContaining({ code: 'HS6034' }))
      expect(() => vm.advance(0)).toThrow(expect.objectContaining({ code: 'HS6034' }))
      expect(vm.snapshot()).toBe(snapshot)
      calls++
    }
    const defs: Record<string, CommandDefinition> = {
      'p.first': {
        run: (c) => c.park(null),
        wake(c) {
          if (phase === 'wake') reenter()
          return c.done()
        },
      },
      'p.block': {
        run(c) {
          if (phase === 'run') reenter()
          c.effect({}, { duration: 0 })
          return c.enterBody()
        },
        mount() {
          if (phase === 'mount') reenter()
        },
        unmount() {
          if (phase === 'unmount') reenter()
        },
        cancel() {
          if (phase === 'cancel') reenter()
        },
      },
    }
    vm = Vm.start(
      options(
        program(
          [
            node('first', 'p.first'),
            node(
              'block',
              'p.block',
              {},
              {
                body: [
                  set('fn', 'n', { call: 'check', args: [] }),
                  node('jump', 'core.jump', { target: lit('done') }),
                ],
              },
            ),
            end,
          ],
          {},
          {
            done: {
              name: 'done',
              params: [],
              body: [node('delay', 'core.wait', { duration: lit(2) }), end],
              src: end.src,
            },
          },
        ),
        defs,
        {
          host: {
            effect() {
              if (phase === 'effect') reenter()
            },
            log() {
              if (phase === 'log') reenter()
            },
          },
          functions: {
            check: {
              minArgs: 0,
              call() {
                if (phase === 'function') reenter()
                return 0
              },
            },
          },
        },
      ),
    )
    vm.input({ kind: 'go' })
    vm.advance(0)
    if (phase === 'log') {
      vm.input({ kind: 'dropped' })
      vm.advance(0)
    }
    expect(vm.diagnostic).toBeUndefined()
    expect(calls).toBeGreaterThan(0)
  },
)

it('bounds same-tick emit loops from handled by the step limit and preserves the queue on the failed step', () => {
  const vm = Vm.start(
    options(
      program([node('block', 'p.block', {}, { handlers: [handler('h')] }), end]),
      {
        'p.block': {
          events: { use: {} },
          run(c) {
            c.emit('use')
            return c.park(null)
          },
          wake(c) {
            c.emit('use')
            return c.park(null)
          },
        },
      },
      { stepLimit: 30 },
    ),
  )
  vm.advance(0)
  expect(vm.diagnostic?.code).toBe('HS6026')
  expect(vm.state.clock.tick).toBe(0)
})

it.each([
  { kind: 'event', target: 1, name: 'use', args: [] },
  { kind: 'event', target: 'i', name: null, args: [] },
  { kind: 'event', target: 'i', name: 'use', args: {} },
])('validates only the shape of event input %j', (input) => {
  const vm = Vm.start(options(program([node('stay', 'p.say'), end]), { 'p.say': say }))
  vm.input(input)
  expect(vm.diagnostic?.code).toBe('HS6023')
  expect(vm.state.queue).toEqual([])
})
