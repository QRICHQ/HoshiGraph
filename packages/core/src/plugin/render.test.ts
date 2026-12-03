import { expect, it } from 'vitest'
import { actingPlugin } from './acting'
import { createPluginHost } from './host'
import type { PluginApi } from './types'

function register(setup: (api: PluginApi) => void) {
  const host = createPluginHost()
  return { host, result: host.register({ id: 'p', setup }, { version: '1' }) }
}
it('collects views, global settings and qualified sampler motions with acting identities', () => {
  const actors: (string | undefined)[] = []
  const { host, result } = register((api) => {
    api.view({
      stage() {
        actors.push(actingPlugin())
        return []
      },
      audio() {
        actors.push(actingPlugin())
        return {}
      },
      effect() {
        actors.push(actingPlugin())
      },
    })
    api.setting('__proto__', {
      type: 'number',
      default: 2,
      min: 1,
      max: 3,
      label: 'Speed',
      logic: true,
    })
    api.motion('schema', {})
    api.motion('bounce', {
      duration: 10,
      params: { height: { type: 'number', default: 1 } },
      sample() {
        actors.push(actingPlugin())
        return {}
      },
    })
    api.transition('fade', {})
  })
  expect(result).toMatchObject({
    ok: true,
    schemas: { motions: ['schema', 'bounce'], transitions: ['fade'] },
  })
  const runtime = host.runtime()
  expect(Object.getOwnPropertyDescriptor(runtime.settings, '__proto__')?.value).toMatchObject({
    owner: 'p',
    default: 2,
  })
  expect(Object.getPrototypeOf(runtime.settings)).toBe(Object.prototype)
  expect(Object.keys(runtime.motions)).toEqual(['p.bounce', 'bounce'])
  expect(runtime.motions.bounce).toBe(runtime.motions['p.bounce'])
  runtime.views.p?.stage?.({} as never)
  runtime.views.p?.audio?.({} as never)
  runtime.views.p?.effect?.({}, {} as never)
  runtime.motions['p.bounce']?.sample(1, {}, () => 0)
  expect(actors).toEqual(['p', 'p', 'p', 'p'])
  expect(actingPlugin()).toBeUndefined()
})
it('rejects duplicate views and settings, including global names owned by another plugin', () => {
  expect(
    register((api) => {
      api.view({})
      api.view({})
    }).result,
  ).toMatchObject({ ok: false, problem: { kind: 'duplicate', registry: 'view' } })
  const def = { type: 'bool' as const, default: true, label: 'Enabled' }
  expect(
    register((api) => {
      api.setting('enabled', def)
      api.setting('enabled', def)
    }).result,
  ).toMatchObject({ ok: false, problem: { kind: 'duplicate', registry: 'setting' } })
  const { host } = register((api) => api.setting('enabled', def))
  expect(
    host.register(
      {
        id: 'q',
        setup(api) {
          api.setting('enabled', def)
        },
      },
      { version: '1' },
    ),
  ).toMatchObject({
    ok: false,
    problem: { kind: 'duplicate', registry: 'setting', name: 'enabled' },
  })
})
it.each(['stage', 'screen', 'audio', 'ui', 'effect'])(
  'rejects a non-function view member: %s',
  (key) => {
    expect(register((api) => api.view({ [key]: 1 } as never)).result).toMatchObject({
      ok: false,
      problem: { kind: 'invalid', registry: 'view' },
    })
  },
)
it.each([
  { type: 'number', default: 11, min: 0, max: 10 },
  { type: 'number', default: -1, min: 0 },
  { type: 'number', default: Infinity },
  { type: 'number', default: '2' },
  { type: 'number', default: 2, step: 0 },
  { type: 'bool', default: 0 },
  { type: 'enum', default: 'bad', values: ['good'] },
  { type: 'enum', default: 'good', values: [1] },
  { type: 'string', default: 'bad' },
])('rejects invalid setting definitions: %j', (def) => {
  expect(
    register((api) => api.setting('setting', { label: 'Setting', ...def } as never)).result,
  ).toMatchObject({ ok: false, problem: { kind: 'invalid', registry: 'setting' } })
})
it.each([
  { duration: -1, sample: () => ({}) },
  { duration: Infinity, sample: () => ({}) },
  { duration: 1, sample: 0 },
  { duration: 1, sample: () => ({}), params: { n: { type: 'number', default: 'bad' } } },
  { duration: 1, sample: () => ({}), params: { n: { type: 'unknown' } } },
  { call() {} },
])('rejects invalid motions: %j', (def) => {
  expect(register((api) => api.motion('motion', def as never)).result).toMatchObject({
    ok: false,
    problem: { kind: 'invalid', registry: 'motion' },
  })
})
it('accepts valid bool/enum settings and restores acting identity after render callbacks throw', () => {
  const { host, result } = register((api) => {
    api.setting('enabled', { type: 'bool', default: true, label: 'Enabled' })
    api.setting('quality', {
      type: 'enum',
      default: 'high',
      values: ['low', 'high'],
      label: 'Quality',
    })
    api.view({
      stage() {
        expect(actingPlugin()).toBe('p')
        throw new Error('view')
      },
    })
  })
  expect(result.ok).toBe(true)
  expect(() => host.runtime().views.p?.stage?.({} as never)).toThrow('view')
  expect(actingPlugin()).toBeUndefined()
})

it('keeps qualified motions but omits ambiguous short names', () => {
  const host = createPluginHost()
  for (const id of ['a', 'b'])
    expect(
      host.register(
        {
          id,
          setup(api) {
            api.motion('jump', { duration: 1, sample: () => ({}) })
          },
        },
        { version: '1' },
      ).ok,
    ).toBe(true)
  expect(Object.keys(host.runtime().motions)).toEqual(['a.jump', 'b.jump'])
})

it('collects opaque slots with owners and rejects cross-plugin duplicates atomically', () => {
  const component = () => null
  const { host, result } = register((api) => api.ui.slot('system.title', component))
  expect(result.ok).toBe(true)
  expect(
    host.register(
      {
        id: 'q',
        setup(api) {
          api.ui.slot('system.menu', component)
          api.ui.slot('system.title', component)
        },
      },
      { version: '1' },
    ),
  ).toMatchObject({
    ok: false,
    problem: { kind: 'duplicate', registry: 'slot', name: 'system.title' },
  })
  expect(host.runtime().slots).toEqual({ 'system.title': { component, owner: 'p' } })
  expect(
    register((api) => {
      api.ui.slot('system.title', component)
      api.ui.slot('system.title', component)
    }).result,
  ).toMatchObject({ ok: false, problem: { kind: 'duplicate', registry: 'slot' } })
})
it.each(['', 'title', '.title', 'system.', 'system.title.more', 'system. title'])(
  'rejects invalid slot names: %s',
  (name) => {
    expect(register((api) => api.ui.slot(name, null)).result).toMatchObject({
      ok: false,
      problem: { kind: 'invalid', registry: 'slot' },
    })
  },
)
it('accepts partial enum value labels and freezes their collected copy', () => {
  const labels = { high: 'High quality' }
  const { host, result } = register((api) =>
    api.setting('quality', {
      type: 'enum',
      label: 'Quality',
      default: 'high',
      values: ['low', 'high'],
      valueLabels: labels,
    }),
  )
  expect(result.ok).toBe(true)
  labels.high = 'Changed'
  expect(host.runtime().settings.quality?.valueLabels).toEqual({ high: 'High quality' })
})
it.each([
  { type: 'bool', default: true, valueLabels: {} },
  { type: 'enum', default: 'a', values: ['a'], valueLabels: { b: 'B' } },
  { type: 'enum', default: 'a', values: ['a'], valueLabels: { a: 1 } },
  { type: 'enum', default: 'a', values: ['a'], valueLabels: [] },
])('rejects invalid value labels: %j', (def) => {
  expect(
    register((api) => api.setting('bad', { ...def, label: 'Bad' } as never)).result,
  ).toMatchObject({ ok: false, problem: { kind: 'invalid', registry: 'setting' } })
})
