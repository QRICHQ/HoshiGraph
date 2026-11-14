import { expect, it, vi } from 'vitest'
import type { CommandContext, CommandDefinition, MountContext } from '../plugin/types'
import { noopSurfaces } from '../render/noop'
import type { Input, VmLogEntry, VmOperation } from './state'
import { end, lit, node, options, program } from './test-support'
import { Vm } from './vm'

const go: Input = { kind: 'action', name: 'advance' }
const parked: CommandDefinition = {
  foreground: true,
  run: (ctx) => ctx.park(1),
  wake: (ctx) => ctx.done(),
}
function advance(vm: Vm): void {
  vm.input(go)
  vm.advance(0)
}

it.each([true, false])(
  'dispatch survives mount, records input, and rejects ended instances: dev=%s',
  (dev) => {
    let ctx!: MountContext
    const logs: VmLogEntry[] = [],
      operations: VmOperation[] = []
    const vm = Vm.start(
      options(
        program([node('a', 'p.say'), end]),
        {
          'p.say': {
            ...parked,
            mount(c) {
              ctx = c
            },
          },
        },
        { dev, host: { log: (e) => logs.push(e), operation: (op) => operations.push(op) } },
      ),
    )
    ctx.dispatch(go)
    expect(operations).toEqual([{ op: 'input', tick: 0, input: go }])
    vm.advance(0)
    expect(vm.status).toBe('ended')
    if (dev) expect(() => ctx.dispatch(go)).toThrow(expect.objectContaining({ code: 'HS6024' }))
    else {
      ctx.dispatch(go)
      expect(logs.at(-1)?.kind).toBe('stale-context')
    }
    expect(vm.status).toBe('ended')
  },
)
it.each([true, false])(
  'rejects dispatch during mount/unmount and reentry without corrupting state: dev=%s',
  (dev) => {
    let ctx!: MountContext
    const logs: VmLogEntry[] = []
    const check = (fn: () => void, code: string): void => {
      if (dev) expect(fn).toThrow(expect.objectContaining({ code }))
      else expect(fn).not.toThrow()
    }
    const vm = Vm.start(
      options(
        program([node('a', 'p.say'), end]),
        {
          'p.say': {
            ...parked,
            mount(c) {
              ctx = c
              check(() => c.dispatch(go), 'HS6025')
            },
            wake(c) {
              check(() => ctx.dispatch(go), 'HS6034')
              return c.done()
            },
            unmount(c) {
              check(() => c.dispatch(go), 'HS6025')
            },
          },
        },
        { dev, host: { log: (e) => logs.push(e) } },
      ),
    )
    expect(vm.state.queue).toEqual([])
    advance(vm)
    expect(vm.status).toBe('ended')
    if (!dev) expect(logs.filter((e) => e.kind === 'stale-context')).toHaveLength(3)
  },
)
it('invalidates dispatch on epoch reset and on rollback even when an instance id is reused', () => {
  const contexts: MountContext[] = []
  const ir = program(
    [
      node('a', 'p.say'),
      node('b', 'p.say'),
      node('reset', 'core.jump', { target: lit('dest') }, { mods: [{ name: 'reset' }] }),
    ],
    {},
    { dest: { name: 'dest', params: [], body: [node('c', 'p.say'), end], src: end.src } },
  )
  const vm = Vm.start(
    options(ir, {
      'p.say': {
        ...parked,
        mount(ctx) {
          contexts.push(ctx)
        },
      },
    }),
  )
  const first = contexts[0] as MountContext
  advance(vm)
  expect(vm.rollback()).toBe(true)
  expect(() => first.dispatch(go)).toThrow(expect.objectContaining({ code: 'HS6024' }))
  const restored = contexts.at(-1) as MountContext
  restored.dispatch(go)
  vm.advance(0)
  advance(vm)
  expect(vm.state.epoch).toBe(1)
  expect(() => restored.dispatch(go)).toThrow(expect.objectContaining({ code: 'HS6024' }))
})
it('provides frozen headless no-op surfaces only to mount/unmount', () => {
  const projector = vi.fn()
  const inspect = (ctx: object): void => {
    for (const key of ['ui', 'stage', 'audio', 'dispatch']) expect(key in ctx).toBe(false)
  }
  const vm = Vm.start(
    options(program([node('a', 'p.say'), end]), {
      'p.say': {
        ...parked,
        run(ctx) {
          inspect(ctx)
          return ctx.park(null)
        },
        prompt(ctx) {
          inspect(ctx)
          return null
        },
        mount(ctx) {
          for (const surface of [ctx.ui, ctx.stage, ctx.audio])
            expect(Object.isFrozen(surface)).toBe(true)
          ctx.ui.mount('slot', projector)
          ctx.stage.motion('char', 'jump')
          ctx.audio.play('voice', 'clip')
          ctx.audio.stop('voice')
        },
      },
    }),
  )
  vm.prompt()
  vm.view(vm.prompt()?.instance ?? '', inspect)
  vm.read(inspect)
  expect(projector).not.toHaveBeenCalled()
  expect(vm.status).toBe('running')
})
it('view re-evaluates text and parked data using the prompt path and rejects writes', () => {
  const vm = Vm.start(
    options(
      program(
        [
          node('a', 'p.say', {
            text: { text: [{ expr: { var: 'n', scope: 'state' } }] },
            value: { expr: { var: 'n', scope: 'state' } },
          }),
          end,
        ],
        { n: 1 },
      ),
      {
        'p.say': {
          ...parked,
          args: { text: { type: 'text' }, value: { type: 'number' } },
          prompt(ctx, data) {
            return { kind: 'say', show: { text: ctx.args.text as never, data } }
          },
          wake(ctx) {
            ctx.update('vars', (v) => {
              v.n = 2
            })
            return ctx.park(2)
          },
        },
      },
    ),
  )
  const instance = vm.prompt()?.instance as string
  expect(vm.view(instance, (v) => Object.hasOwn(v, 'definitions'))).toBe(false)
  expect(vm.view('absent', () => 'bad')).toBeUndefined()
  expect(vm.view(instance, (v) => ({ args: v.args, parked: v.parked }))).toEqual({
    args: { text: [{ text: '1' }], value: 1 },
    parked: 1,
  })
  advance(vm)
  expect(vm.view(instance, (v) => ({ args: v.args, parked: v.parked }))).toEqual({
    args: { text: [{ text: '2' }], value: 1 },
    parked: 2,
  })
  const snapshot = vm.snapshot()
  expect(() =>
    vm.view(instance, (v) => (v as unknown as CommandContext).update('vars', () => ({}))),
  ).toThrow(expect.objectContaining({ code: 'HS6025' }))
  expect(() =>
    vm.view(instance, (v) => {
      ;(v.vars as { n: number }).n = 3
    }),
  ).toThrow()
  expect(() => vm.read((v) => (v as CommandContext).update('vars', () => ({})))).toThrow(
    expect.objectContaining({ code: 'HS6025' }),
  )
  expect(() => vm.read(() => vm.input(go))).toThrow(expect.objectContaining({ code: 'HS6034' }))
  expect(vm.read((v) => ({ n: v.vars.n, block: v.block, now: v.now }))).toEqual({
    n: 2,
    block: null,
    now: 0,
  })
  expect(vm.snapshot()).toBe(snapshot)
  expect(vm.status).toBe('running')
})
it('releases after unmount, rollback, rollforward, and disposal before loading', () => {
  const trace: string[] = [],
    release = vi.fn((id: string) => {
      trace.push(`release:${id}`)
    })
  const opts = options(
    program([node('a', 'p.say'), node('b', 'p.say'), end]),
    {
      'p.say': {
        ...parked,
        unmount(ctx) {
          trace.push(`unmount:${ctx.node.id}`)
        },
      },
    },
    { host: { surfaces: () => noopSurfaces, release } },
  )
  const vm = Vm.start(opts)
  const first = vm.prompt()?.instance as string
  advance(vm)
  const second = vm.prompt()?.instance as string
  expect(trace).toEqual(['unmount:a', `release:${first}`])
  vm.rollback()
  vm.rollforward()
  expect(trace.slice(2)).toEqual([
    'unmount:b',
    `release:${second}`,
    'unmount:a',
    `release:${first}`,
  ])
  const save = vm.save()
  vm.dispose()
  expect(trace.slice(-2)).toEqual(['unmount:b', `release:${second}`])
  const loaded = Vm.load(opts, save)
  expect(loaded.kind).toBe('resumed')
  for (const call of [
    () => vm.state,
    () => vm.status,
    () => vm.diagnostic,
    () => vm.persistent,
    () => vm.settings,
    () => vm.history,
    () => vm.readIds(),
    () => vm.isRead('a'),
    () => vm.snapshot(),
    () => vm.save(),
    () => vm.prompt(),
    () => vm.waiting(),
    () => vm.nextTick(),
    () => vm.input(go),
    () => vm.advance(0),
    () => vm.emit(first, 'x'),
    () => vm.view(first, () => null),
    () => vm.read(() => null),
    () => vm.rollback(),
    () => vm.rollforward(),
    () => vm.dispose(),
  ])
    expect(call).toThrow(expect.objectContaining({ code: 'HS6051' }))
})
it('disposal releases every waiting instance even if an inner unmount fails', () => {
  const released: string[] = [],
    logs: VmLogEntry[] = [],
    unmounted: string[] = []
  const vm = Vm.start(
    options(
      program([node('outer', 'p.outer', {}, { body: [node('inner', 'p.say')] })]),
      {
        'p.outer': {
          body: 'script',
          run: (ctx) => ctx.enterBody(),
          unmount() {
            unmounted.push('outer')
          },
        },
        'p.say': {
          ...parked,
          unmount() {
            unmounted.push('inner')
            throw new Error('failed')
          },
        },
      },
      { host: { release: (id) => released.push(id), log: (e) => logs.push(e) } },
    ),
  )
  const ids = vm.state.fibers[0]?.frames[0]?.path.map((a) => a.instance).reverse()
  expect(() => vm.dispose()).not.toThrow()
  expect(unmounted).toEqual(['inner'])
  expect(released).toEqual(ids)
  expect(logs.map((e) => e.kind)).toEqual(['unmount-failed'])
})

it('allows surface cleanup during reset unmount and rejects the released surface afterward', () => {
  let ctx!: MountContext
  const stop = vi.fn()
  const vm = Vm.start(
    options(
      program(
        [
          node(
            'outer',
            'p.outer',
            {},
            {
              body: [
                node('say', 'p.say'),
                node('reset', 'core.jump', { target: lit('dest') }, { mods: [{ name: 'reset' }] }),
              ],
            },
          ),
        ],
        {},
        { dest: { name: 'dest', params: [], body: [end], src: end.src } },
      ),
      {
        'p.outer': {
          body: 'script',
          run: (c) => c.enterBody(),
          mount(c) {
            ctx = c
          },
          unmount(c) {
            c.audio.stop('voice')
          },
        },
        'p.say': parked,
      },
      { host: { surfaces: () => ({ ...noopSurfaces, audio: { ...noopSurfaces.audio, stop } }) } },
    ),
  )
  advance(vm)
  expect(vm.status).toBe('ended')
  expect(stop).toHaveBeenCalledWith('voice')
  expect(() => ctx.audio.stop('voice')).toThrow(expect.objectContaining({ code: 'HS6024' }))
  expect(vm.view('i2', () => 'not waiting')).toBeUndefined()
})
it('disposal cleans up resources left behind by an aborted normal unmount pass', () => {
  const release = vi.fn()
  const vm = Vm.start(
    options(
      program([node('outer', 'p.outer', {}, { body: [node('inner', 'p.say')] })]),
      {
        'p.outer': { body: 'script', run: (ctx) => ctx.enterBody() },
        'p.say': {
          ...parked,
          wake: (ctx) => ctx.done(),
          unmount() {
            throw new Error('failed')
          },
        },
      },
      { host: { release } },
    ),
  )
  advance(vm)
  expect(vm.status).toBe('halted')
  vm.dispose()
  expect(new Set(release.mock.calls.map(([id]) => id)).size).toBe(2)
})
