import { expect, it, vi } from 'vitest'
import { createPluginHost } from '../plugin/host'
import type { CommandContext, MountContext, PluginDefinition } from '../plugin/types'
import { end, node, options, program } from '../vm/test-support'
import { Vm } from '../vm/vm'
import { createRenderHost } from './host'

function setup(plugins: PluginDefinition[]) {
  const host = createPluginHost()
  for (const plugin of plugins) expect(host.register(plugin, { version: '1' }).ok).toBe(true)
  return host.runtime()
}
it('preserves null projector props so the UI can hide a mounted slot', () => {
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.command('wait', {
          run: (ctx) => ctx.park(null),
          mount(ctx) {
            ctx.ui.mount('dialog.choice', () => null)
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} })
  const vm = Vm.start(
    options(program([node('wait', 'p.wait')]), runtime.commands, { host: host.hooks }),
  )
  expect(host.frame(vm, 'live').ui).toEqual([
    { instance: expect.any(String), slot: 'dialog.choice', props: null },
  ])
  vm.dispose()
})
it('projects UI once per revision and restores slot visibility from saved state', () => {
  const props = { items: ['key'], select: () => 'key' }
  const project = vi.fn(
    (visible: boolean): Record<string, unknown> =>
      visible ? { 'hud.bag': props, 'hud.timer': 5 } : { 'hud.bag': null },
  )
  const runtime = setup([
    {
      id: 'bag',
      setup(api) {
        api.view({ ui: (view) => project(view.vars.visible === true) })
        api.command('wait', {
          foreground: true,
          run: (ctx) => ctx.park(null),
          wake(ctx) {
            ctx.update('vars', (vars) => {
              vars.visible = false
            })
            return ctx.park(null)
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} })
  const opts = options(program([node('wait', 'bag.wait')], { visible: true }), runtime.commands)
  const vm = Vm.start(opts)
  const save = vm.save()
  const first = host.frame(vm, 'live').ui
  expect(first).toEqual([
    { instance: 'view:bag', slot: 'hud.bag', props },
    { instance: 'view:bag', slot: 'hud.timer', props: 5 },
  ])
  expect(first[0]?.props).not.toBe(props)
  vm.advance(10)
  expect(host.frame(vm, 'live').ui).toBe(first)
  expect(project).toHaveBeenCalledTimes(1)
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(host.frame(vm, 'live').ui).toEqual([])
  expect(project).toHaveBeenCalledTimes(2)
  vm.dispose()
  const loaded = Vm.load(opts, save)
  if (loaded.kind !== 'resumed') throw new Error('Expected resumed VM')
  expect(host.frame(loaded.vm, 'restore').ui).toEqual(first)
  loaded.vm.dispose()
})
it('routes effects by spec prefix, qualifies local keys, and preserves ticks and duration', () => {
  const routed = vi.fn()
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.command('run', {
          run(ctx) {
            ctx.effect({ op: 'q.flash' }, { duration: 40 })
            return ctx.park(null)
          },
        })
        api.view({ effect: routed })
      },
    },
    {
      id: 'q',
      setup(api) {
        api.view({
          effect(spec, fx) {
            expect(spec).toEqual({ op: 'q.flash' })
            expect(fx.duration).toBe(40)
            fx.stage.transition('bg', { name: 'fade', duration: fx.duration })
            fx.stage.move('p/bg', 10)
            fx.stage.motion('char', 'jump', [2])
            fx.stage.screen('flash', { color: 'red' })
            fx.audio.play('sfx', 'ping')
            fx.audio.stop('voice', 5)
            fx.audio.fade('music', 10, 20)
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} })
  const vm = Vm.start(
    options(program([node('run', 'p.run'), end]), runtime.commands, { host: host.hooks }),
  )
  vm.advance(12)
  const frame = host.frame(vm, 'live')
  expect(routed).not.toHaveBeenCalled()
  expect(frame.stage.intents).toEqual([
    { kind: 'transition', key: 'q/bg', transition: { name: 'fade', duration: 40 }, at: 0 },
    { kind: 'move', key: 'p/bg', duration: 10, at: 0 },
    { kind: 'motion', key: 'q/char', name: 'jump', args: [2], at: 0 },
    { kind: 'screen', name: 'flash', args: { color: 'red' }, duration: 40, at: 0 },
  ])
  expect(frame.audio.intents).toEqual([
    { kind: 'play', channel: 'sfx', asset: 'ping', at: 0 },
    { kind: 'stop', channel: 'voice', fade: 5, at: 0 },
    { kind: 'fade', channel: 'music', fadeIn: 10, fadeOut: 20, at: 0 },
  ])
  expect(host.frame(vm, 'live').stage.intents).toEqual([])
  host.hooks.effect({ spec: { op: 'q.flash' }, at: 12, duration: 40, instance: '', fiber: '' })
  expect(host.frame(vm, 'restore').stage.intents).toEqual([])
  expect(host.frame(vm, 'live').audio.intents).toEqual([])
})
it('projects definitions, caches props and scenes by committed identity, and preserves mount order', () => {
  const outer = vi.fn((v) => ({ value: v.vars.n })),
    inner = vi.fn((v) => v.parked)
  const stage = vi.fn((v) => [
    { key: 'char', x: 0, y: 0, src: v.definitions.characters.hina.sprite.root },
  ])
  let mounted!: MountContext
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.view({ stage, audio: () => ({ music: { asset: 'theme', loop: true } }) })
        api.command('outer', {
          body: 'script',
          run: (ctx) => ctx.enterBody(),
          mount(ctx) {
            ctx.ui.mount('outer', outer)
            ctx.ui.mount('second', () => 2)
          },
        })
        api.command('say', {
          foreground: true,
          run: (ctx) => ctx.park(0),
          wake(ctx, data) {
            ctx.update('vars', (v) => {
              v.n = Number(v.n) + 1
            })
            return ctx.park(Number(data) + 1)
          },
          mount(ctx) {
            mounted = ctx
            ctx.ui.mount('inner', inner)
            ctx.stage.motion('char', 'appear')
          },
        })
      },
    },
  ])
  const host = createRenderHost({
    runtime,
    characters: { hina: { sprite: { type: 'single', root: 'hina' } } },
  })
  const vm = Vm.start(
    options(
      program([node('outer', 'p.outer', {}, { body: [node('say', 'p.say')] })], { n: 0 }),
      runtime.commands,
      { host: host.hooks },
    ),
  )
  vm.advance(7)
  mounted.stage.motion('char', 'jump')
  mounted.audio.play('voice', 'line')
  const first = host.frame(vm, 'live'),
    second = host.frame(vm, 'live')
  expect(first.stage.nodes).toEqual([{ key: 'p/char', x: 0, y: 0, src: 'hina' }])
  expect(first.stage.intents.map((i) => i.at)).toEqual([0, 7])
  expect(first.audio.intents[0]?.at).toBe(7)
  expect(first.ui.map((slot) => slot.slot)).toEqual(['outer', 'second', 'inner'])
  expect(first.ui.map((slot) => slot.props)).toEqual([{ value: 0 }, 2, 0])
  expect(second.revision).toBe(first.revision)
  expect(second.stage.nodes).toBe(first.stage.nodes)
  expect(second.audio.channels).toBe(first.audio.channels)
  expect(second.ui).toBe(first.ui)
  expect(stage).toHaveBeenCalledTimes(1)
  expect(outer).toHaveBeenCalledTimes(1)
  vm.input({ kind: 'go' })
  vm.advance(0)
  const third = host.frame(vm, 'live')
  expect(third.revision).toBe(second.revision + 1)
  expect(third.ui.map((slot) => slot.props)).toEqual([{ value: 1 }, 2, 1])
  expect(inner).toHaveBeenCalledTimes(2)
  vm.dispose()
  expect(() => mounted.audio.play('voice', 'stale')).toThrow(
    expect.objectContaining({ code: 'HS6024' }),
  )
})
it('isolates throwing projections/effects/projectors and reports channel collisions with first wins', () => {
  const log = vi.fn()
  const runtime = setup([
    {
      id: 'bad',
      setup(api) {
        api.view({
          ui() {
            throw new Error('ui failed')
          },
          stage() {
            throw new Error('stage failed')
          },
          audio() {
            return { music: { asset: 'first', loop: true } }
          },
          effect(_spec, fx) {
            fx.stage.motion('bad', 'jump')
            throw new Error('effect failed')
          },
        })
        api.command('say', {
          run(ctx) {
            ctx.effect({ op: 'bad.effect' }, { duration: 0 })
            return ctx.park(null)
          },
          mount(ctx) {
            ctx.ui.mount('bad', () => {
              throw new Error('projector failed')
            })
            ctx.ui.mount('good', () => 'visible')
          },
        })
      },
    },
    {
      id: 'good',
      setup(api) {
        api.view({
          ui: () => ({ good: 'first' }),
          stage: () => [{ key: 'external/key', src: 'bg', x: 1, y: 2 }],
          audio: () => ({ music: { asset: 'second', loop: true }, ambient: null }),
        })
      },
    },
    {
      id: 'later',
      setup(api) {
        api.view({ ui: () => ({ good: 'second' }) })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {}, dev: true, log })
  const vm = Vm.start(
    options(program([node('say', 'bad.say'), end]), runtime.commands, { host: host.hooks }),
  )
  const frame = host.frame(vm, 'live')
  expect(vm.status).toBe('running')
  expect(frame.stage.nodes.map((n) => n.key)).toEqual(['external/key'])
  expect(frame.stage.intents).toEqual([])
  expect(frame.audio.channels).toEqual({ music: { asset: 'first', loop: true }, ambient: null })
  expect(frame.ui).toEqual([
    { instance: 'view:good', slot: 'good', props: 'first' },
    { instance: expect.any(String), slot: 'good', props: 'visible' },
  ])
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'bad.ui', message: 'Plugin ui failed: ui failed' }),
  )
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'later',
      message: 'UI slot good is already projected; ignoring later',
    }),
  )
  expect(log).toHaveBeenCalledTimes(6)
})
it('restore drops effects and mount intents after disposal and load without retaining old slots', () => {
  let mounts = 0
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.command('say', {
          run: (ctx) => ctx.park(null),
          mount(ctx) {
            mounts++
            ctx.ui.mount('slot', () => mounts)
            ctx.audio.play('voice', 'line')
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} })
  const opts = options(program([node('say', 'p.say'), end]), runtime.commands, { host: host.hooks })
  const vm = Vm.start(opts),
    save = vm.save()
  expect(host.frame(vm, 'live').ui).toHaveLength(1)
  vm.dispose()
  const loaded = Vm.load(opts, save)
  if (loaded.kind !== 'resumed') throw new Error('load failed')
  const frame = host.frame(loaded.vm, 'restore')
  expect(frame.ui.map((slot) => slot.props)).toEqual([2])
  expect(frame.audio.intents).toEqual([])
})
it('inline reads committed state and defaults, routes effects without changing VM state or recording', () => {
  const seen = vi.fn(),
    log = vi.fn(),
    operation = vi.fn()
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.command('flash', {
          inline: true,
          args: { color: { type: 'string', default: 'red' } },
          run(ctx) {
            seen(
              ctx.args.color,
              ctx.vars.n,
              ctx.slice('p'),
              ctx.characters.hina?.name,
              ctx.settings.speed,
              ctx.now,
              ctx.node.op,
            )
            ctx.effect({ op: 'p.flash' }, { duration: 10 })
            ctx.diagnostic('flash')
            return ctx.done()
          },
        })
        api.command('say', { run: (ctx) => ctx.park(null) })
        api.view({
          effect(_spec, fx) {
            fx.stage.screen('flash')
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {}, log })
  const vm = Vm.start(
    options(program([node('say', 'p.say')], { n: 3 }), runtime.commands, {
      characters: { hina: { name: 'Hina', groups: {} } },
      settings: { speed: 2 },
      slices: { p: { initial: 7 } },
      host: { ...host.hooks, operation },
    }),
  )
  host.frame(vm, 'live')
  const snapshot = vm.snapshot()
  host.inline({ op: 'p.flash', args: {} }, 42)
  expect(seen).toHaveBeenCalledWith('red', 3, 7, 'Hina', 2, 42, 'p.flash')
  expect(vm.snapshot()).toBe(snapshot)
  expect(operation).not.toHaveBeenCalled()
  expect(host.frame(vm, 'live').stage.intents).toEqual([
    { kind: 'screen', name: 'flash', args: {}, at: 42, duration: 10 },
  ])
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ message: 'flash', tick: 42 }))
  expect(() => host.inline({ op: 'p.say', args: {} }, 42)).toThrow(
    expect.objectContaining({ code: 'HS6050' }),
  )
  expect(() => host.inline({ op: 'core.end', args: {} }, 42)).toThrow(
    expect.objectContaining({ code: 'HS6050' }),
  )
})
it.each([
  'update',
  'park',
  'detach',
  'enterBody',
  'enterItem',
  'emit',
  'random',
  'dispatch',
  'persistent',
  'ui',
  'stage',
  'audio',
])("inline denies %s and discards a failing run's effects", (member) => {
  let retained!: CommandContext
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.command('bad', {
          inline: true,
          run(ctx) {
            retained = ctx
            ctx.effect({ op: 'p.fx' }, { duration: 1 })
            Reflect.get(ctx, member)
            return ctx.done()
          },
        })
        api.view({
          effect(_spec, fx) {
            fx.stage.screen('flash')
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} }),
    vm = Vm.start(options(program([end])))
  host.frame(vm, 'live')
  expect(() => host.inline({ op: 'p.bad', args: {} }, 0)).toThrow(
    expect.objectContaining({ code: 'HS6050' }),
  )
  expect(() => retained.done()).toThrow(expect.objectContaining({ code: 'HS6050' }))
  expect(host.frame(vm, 'live').stage.intents).toEqual([])
  expect(vm.status).toBe('ended')
})

it('keeps intent delivery order and routes inline specs through the command owner', () => {
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.command('say', {
          run(ctx) {
            ctx.effect({ op: 'p.effect' }, { duration: 0 })
            return ctx.park(null)
          },
          mount(ctx) {
            ctx.stage.motion('char', 'mount')
          },
        })
        api.command('inline', {
          inline: true,
          run(ctx) {
            ctx.effect({ custom: 'inline' }, { duration: 0 })
            return ctx.done()
          },
        })
        api.view({
          effect(_spec, fx) {
            fx.stage.motion('char', 'effect')
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} })
  const vm = Vm.start(
    options(program([node('say', 'p.say')]), runtime.commands, { host: host.hooks }),
  )
  const frame = host.frame(vm, 'live')
  expect(frame.stage.intents.map((i) => ('name' in i ? i.name : ''))).toEqual(['effect', 'mount'])
  host.inline({ op: 'p.inline', args: {} }, 1)
  expect(host.frame(vm, 'live').stage.intents).toEqual([
    { kind: 'motion', key: 'p/char', name: 'effect', args: [], at: 1 },
  ])
})

it('keeps projections and frame revision stable across time while delivering intents', () => {
  const stage = vi.fn(() => []),
    audio = vi.fn(() => ({})),
    props = vi.fn(() => ({}))
  let mounted: MountContext | undefined
  const runtime = setup([
    {
      id: 'p',
      setup(api) {
        api.view({ stage, audio })
        api.command('wait', {
          run: (ctx) => ctx.park(null),
          mount(ctx) {
            mounted = ctx
            ctx.ui.mount('dialog.textbox', props)
          },
        })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} })
  const vm = Vm.start(
    options(program([node('wait', 'p.wait')]), runtime.commands, { host: host.hooks }),
  )
  const first = host.frame(vm, 'restore')
  vm.advance(100)
  mounted?.audio.play('sfx', 'ping')
  const frame = host.frame(vm, 'live')
  expect(frame.now).toBe(100)
  expect(frame.revision).toBe(first.revision)
  expect(frame.ui).toBe(first.ui)
  expect(frame.stage.nodes).toBe(first.stage.nodes)
  for (const fn of [stage, audio, props]) expect(fn).toHaveBeenCalledTimes(1)
  expect(frame.audio.intents).toEqual([{ kind: 'play', channel: 'sfx', asset: 'ping', at: 100 }])
  vm.input({ kind: 'setting', name: 'speed', value: 2 })
  expect(host.frame(vm, 'live').revision).toBeGreaterThan(first.revision)
  for (const fn of [stage, audio, props]) expect(fn).toHaveBeenCalledTimes(2)
  const loaded = Vm.load(
    options(program([node('wait', 'p.wait')]), runtime.commands, { host: host.hooks }),
    vm.save(),
  )
  if (loaded.kind !== 'resumed') throw new Error('Expected resumed VM')
  expect(host.frame(loaded.vm, 'restore').revision).toBeGreaterThan(frame.revision)
  loaded.vm.dispose()
  vm.dispose()
})
it('merges screen fields from the first plugin that projects each and qualifies the focus', () => {
  const runtime = setup([
    {
      id: 'a',
      setup(api) {
        api.view({ screen: () => ({ camera: { zoom: 1.5, focus: 'char:hina' }, tint: 'night' }) })
        api.command('wait', { run: (ctx) => ctx.park(null) })
      },
    },
    {
      id: 'b',
      setup(api) {
        api.view({ screen: () => ({ camera: { zoom: 3 }, tint: 'sepia', weather: 'rain' }) })
      },
    },
  ])
  const host = createRenderHost({ runtime, characters: {} })
  const vm = Vm.start(options(program([node('wait', 'a.wait')]), runtime.commands))
  expect(host.frame(vm, 'live').stage.screen).toEqual({
    camera: { zoom: 1.5, focus: 'a/char:hina' },
    tint: 'night',
    weather: 'rain',
  })
  vm.dispose()
})
