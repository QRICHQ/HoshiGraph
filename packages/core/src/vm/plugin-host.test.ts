import { expect, it } from 'vitest'
import { actingPlugin } from '../plugin/acting'
import { createPluginHost } from '../plugin/host'
import type {
  CommandContext,
  CommandReadContext,
  FunctionContext,
  PluginApi,
} from '../plugin/types'
import type { VmLogEntry } from './state'
import { end, node, options, program } from './test-support'
import { Vm } from './vm'

function hostWith(run: (api: PluginApi) => void) {
  const host = createPluginHost()
  host.register(
    {
      id: 'other',
      setup(api) {
        api.slice('other', { initial: 10 })
      },
    },
    { version: '1' },
  )
  host.register(
    {
      id: 'p',
      setup(api) {
        api.slice('p', { initial: 0 })
        run(api)
      },
    },
    { version: '1' },
  )
  return host
}
it.each([false, true])(
  "allows reading other slices but only writing the instruction's own slice and halts at the failed node after rollback for %s",
  (foreign) => {
    const host = hostWith((api) =>
      api.command('c', {
        run(ctx) {
          ctx.update('p', () => Number(ctx.slice('other')))
          ctx.update('vars', (vars) => {
            vars.changed = true
          })
          if (foreign) ctx.update('other', () => 12)
          return ctx.done()
        },
      }),
    )
    const vm = Vm.start({
      ...options(program([node('c', 'p.c'), end])),
      ...host.runtime(),
      settings: {},
    })
    if (foreign) {
      expect(vm.diagnostic).toMatchObject({
        code: 'HS6041',
        node: 'c',
        params: { target: 'other', owner: 'other', actor: 'p' },
      })
      expect(vm.status).toBe('halted')
      expect(vm.state.slices).toEqual({ p: 0, other: 10 })
      expect(vm.state.vars).toEqual({})
      expect(vm.state.fibers[0]?.frames[0]?.path.at(-1)?.node).toBe('c')
    } else {
      expect(vm.diagnostic).toBeUndefined()
      expect(vm.state.slices.p).toBe(10)
    }
  },
)
it.each([false, true])(
  'checks write function ownership against its registered identity for %s',
  (foreign) => {
    const host = hostWith((api) =>
      api.fn('change', {
        minArgs: 0,
        effect: 'write',
        call(ctx) {
          ctx.update('p', () => 1)
          if (foreign) ctx.update('other', () => 2)
          return null
        },
      }),
    )
    const ir = program([
      node('call', 'core.set', { value: { expr: { call: 'change', args: [] } } }),
      end,
    ])
    const vm = Vm.start({ ...options(ir), ...host.runtime(), settings: {} })
    expect(vm.diagnostic?.code).toBe(foreign ? 'HS6041' : undefined)
    expect(vm.state.slices.p).toBe(foreign ? 0 : 1)
  },
)

type Service = { change(ctx: FunctionContext, callback?: () => void): void }
function serviceHost(mode: 'normal' | 'after' | 'throw' | 'closure') {
  const host = createPluginHost()
  host.register(
    {
      id: 'inventory',
      setup(api) {
        api.slice('inventory', { initial: 0 })
        api.provide('inventory', {
          change(ctx: FunctionContext) {
            ctx.update('inventory', () => 1)
            if (mode === 'throw') throw new Error('inner')
          },
        })
      },
    },
    { version: '1', provides: ['inventory'] },
  )
  host.register(
    {
      id: 'stage',
      setup(api) {
        api.slice('stage', { initial: 0 })
        const inv = api.use<Service>('inventory')
        api.provide('stage', {
          change(ctx: FunctionContext, callback?: () => void) {
            ctx.update('stage', () => 1)
            try {
              inv.change(ctx)
            } catch {
              expect(actingPlugin()).toBe('stage')
            }
            ctx.update('stage', () => 2)
            callback?.()
          },
        })
      },
    },
    { version: '1', provides: ['stage'], dependsOn: ['inventory'] },
  )
  host.register(
    {
      id: 'vn',
      setup(api) {
        api.slice('vn', { initial: 0 })
        const stage = api.use<Service>('stage')
        api.command('c', {
          run(ctx) {
            stage.change(
              ctx,
              mode === 'closure'
                ? () => {
                    expect(actingPlugin()).toBe('stage')
                    ctx.update('vn', () => 3)
                  }
                : undefined,
            )
            ctx.update('vn', () => 1)
            if (mode === 'after' || mode === 'throw') ctx.update('stage', () => 3)
            return ctx.done()
          },
        })
      },
    },
    { version: '1', dependsOn: ['stage'] },
  )
  return host
}
it.each(['normal', 'after', 'throw', 'closure'] as const)(
  'restores identity across nested services and runs plain closures as the provider for %s',
  (mode) => {
    const host = serviceHost(mode)
    const vm = Vm.start({
      ...options(program([node('c', 'vn.c'), end])),
      ...host.runtime(),
      settings: {},
    })
    if (mode === 'normal') {
      expect(vm.diagnostic).toBeUndefined()
      expect(vm.state.slices).toEqual({ inventory: 1, stage: 2, vn: 1 })
    } else {
      expect(vm.diagnostic).toMatchObject({
        code: 'HS6041',
        params:
          mode === 'closure'
            ? { actor: 'stage', owner: 'vn', target: 'vn' }
            : { actor: 'vn', owner: 'stage', target: 'stage' },
      })
      expect(vm.state.slices).toEqual({ inventory: 0, stage: 0, vn: 0 })
    }
    expect(actingPlugin()).toBeUndefined()
  },
)
it('allows writes to manual slices without an owner and rejects writes to owned slices without an identity', () => {
  for (const owner of [undefined, 'p']) {
    const vm = Vm.start(
      options(
        program([node('c', 'manual'), end]),
        {
          manual: {
            run(ctx) {
              ctx.update('p', () => 1)
              return ctx.done()
            },
          },
        },
        { slices: { p: { initial: 0, owner } } },
      ),
    )
    expect(vm.state.slices.p).toBe(owner ? 0 : 1)
    if (owner) expect(vm.diagnostic).toMatchObject({ code: 'HS6041', params: { actor: null } })
  }
})
it.each([true, false])(
  'exposes the current node to run, wake and mount and expires their contexts with dev=%s',
  (dev) => {
    const contexts: CommandReadContext[] = []
    const seen: unknown[] = []
    const logs: VmLogEntry[] = []
    const host = hostWith((api) =>
      api.command('c', {
        foreground: true,
        run(ctx) {
          contexts.push(ctx)
          seen.push(ctx.node)
          return ctx.park(null)
        },
        mount(ctx) {
          contexts.push(ctx)
          seen.push(ctx.node)
        },
        wake(ctx) {
          contexts.push(ctx)
          seen.push(ctx.node)
          return ctx.done()
        },
      }),
    )
    const vm = Vm.start({
      ...options(program([node('c', 'p.c'), end])),
      ...host.runtime(),
      settings: {},
      dev,
      host: { log: (e) => logs.push(e) },
    })
    vm.input({ kind: 'action', name: 'advance' })
    vm.advance(0)
    expect(seen).toEqual(Array(3).fill({ id: 'c', op: 'p.c' }))
    for (const ctx of contexts) {
      if (dev) expect(() => ctx.node).toThrow('Context is no longer active')
      else expect(ctx.node).toBeUndefined()
    }
    expect(logs).toHaveLength(dev ? 0 : 3)
  },
)
it.each(['commit', 'rollback', 'invalid', 'mount', 'unmount', 'wake', 'cancel'] as const)(
  'delivers plugin diagnostics only after commit and checks write capability and type for %s',
  (mode) => {
    const logs: VmLogEntry[] = []
    const host = hostWith((api) =>
      api.command('c', {
        foreground: true,
        run(ctx) {
          ctx.diagnostic('run')
          ctx.update('p', () => 1)
          if (mode === 'rollback') throw new Error('rollback')
          if (mode === 'invalid') ctx.diagnostic(1 as never)
          return mode === 'cancel'
            ? ctx.enterBody()
            : mode === 'commit'
              ? ctx.done()
              : ctx.park(null)
        },
        mount(ctx) {
          if (mode === 'mount') (ctx as unknown as CommandContext).diagnostic('mount')
        },
        unmount(ctx) {
          if (mode === 'unmount') (ctx as unknown as CommandContext).diagnostic('unmount')
        },
        wake(ctx) {
          ctx.diagnostic('wake')
          return ctx.done()
        },
        cancel(ctx) {
          ctx.diagnostic('cancel')
        },
      }),
    )
    const vm = Vm.start({
      ...options(program([node('c', 'p.c', {}, { body: [end] }), end])),
      ...host.runtime(),
      settings: {},
      host: { log: (e) => logs.push(e) },
    })
    if (mode === 'wake' || mode === 'unmount') {
      vm.input({ kind: 'action', name: 'advance' })
      vm.advance(0)
    }
    if (mode === 'rollback' || mode === 'invalid') {
      expect(logs).toEqual([])
      expect(vm.state.slices.p).toBe(0)
      expect(vm.diagnostic?.code).toBe(mode === 'invalid' ? 'HS6023' : 'HS6021')
    } else {
      expect(logs[0]).toMatchObject({
        kind: 'plugin-diagnostic',
        tick: 0,
        message: 'run',
        id: expect.any(String),
      })
      if (mode === 'mount' || mode === 'unmount') expect(vm.diagnostic?.code).toBe('HS6025')
      if (mode === 'wake' || mode === 'cancel') expect(logs.map((e) => e.message)).toContain(mode)
      expect(logs.map((e) => e.message)).not.toContain('mount')
      expect(logs.map((e) => e.message)).not.toContain('unmount')
    }
  },
)
