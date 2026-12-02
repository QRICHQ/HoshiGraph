import { createRegistry, type FunctionSchema } from '@hoshigraph/script'
import { expect, it, vi } from 'vitest'
import { RuntimeError } from '../diagnostics'
import { actingPlugin } from './acting'
import { createPluginHost } from './host'
import type { PluginDefinition } from './types'

function register(definition: PluginDefinition, version: string) {
  return createPluginHost().register(definition, { version })
}

import { isPluginDefinition, type PluginApi } from './types'

it('recognizes plugin definitions by structure without relying on a brand or instance', () => {
  expect(isPluginDefinition({ id: 'x', setup() {} })).toBe(true)
  for (const value of [
    null,
    undefined,
    {},
    { id: 'x' },
    { id: 1, setup() {} },
    { id: 'x', setup: 3 },
  ])
    expect(isPluginDefinition(value)).toBe(false)
})
it('runs setup once, omits empty categories and projects nested fields independently of the definition', () => {
  const extra = () => 'runtime'
  const nested = {
    type: 'list' as const,
    of: { type: 'enum' as const, values: ['one'], extra },
    extra,
  }
  const command = {
    ai: { description: 'Run a block', pitfalls: ['Requires a body'], extra },
    flow: 'body' as const,
    body: 'script' as const,
    modifiers: ['once'],
    parent: ['x.parent'],
    args: { nested },
    items: { label: 'text' as const, modifiers: ['once'], extra },
    events: { change: { args: [nested], modifiers: ['once'], extra } },
    returns: nested,
    run: () => undefined,
  }
  const setup = vi.fn((api: PluginApi) => {
    api.command('z', command)
    api.command('a', {})
    api.tag('tag', { paired: true, arg: nested })
    api.modifier('mod', { arg: 'none' })
    api.fn('f', { minArgs: 1, maxArgs: 2, call: extra })
  })
  const result = register({ id: 'x', setup }, '1.0.0')
  expect(setup).toHaveBeenCalledTimes(1)
  if (!result.ok) throw new Error('collection failed')
  expect(result.schemas).toEqual({
    id: 'x',
    version: '1.0.0',
    commands: {
      z: {
        ai: { description: 'Run a block', pitfalls: ['Requires a body'] },
        flow: 'body',
        body: 'script',
        modifiers: ['once'],
        parent: ['x.parent'],
        args: { nested: { type: 'list', of: { type: 'enum', values: ['one'] } } },
        items: { label: 'text', modifiers: ['once'] },
        events: {
          change: {
            args: [{ type: 'list', of: { type: 'enum', values: ['one'] } }],
            modifiers: ['once'],
          },
        },
        returns: { type: 'list', of: { type: 'enum', values: ['one'] } },
      },
      a: {},
    },
    tags: { tag: { paired: true, arg: { type: 'list', of: { type: 'enum', values: ['one'] } } } },
    modifiers: { mod: { arg: 'none' } },
    functions: { f: { minArgs: 1, maxArgs: 2 } },
  })
  expect(Object.keys(result.schemas.commands ?? {})).toEqual(['z', 'a'])
  expect(result.schemas).not.toHaveProperty('motions')
  expect(result.schemas).not.toHaveProperty('transitions')
  expect(JSON.parse(JSON.stringify(result.schemas))).toEqual(result.schemas)
  nested.of.values.push('two')
  command.modifiers.push('if')
  expect(result.schemas.commands?.z?.args?.nested?.of?.values).toEqual(['one'])
  expect(result.schemas.commands?.z?.modifiers).toEqual(['once'])
})
it('keeps only action and transition names in registration order', () => {
  expect(
    register(
      {
        id: 'x',
        setup(api) {
          api.motion('z', {})
          api.motion('a', {})
          api.transition('fade', {})
        },
      },
      '1',
    ),
  ).toEqual({
    ok: true,
    issues: [],
    schemas: { id: 'x', version: '1', motions: ['z', 'a'], transitions: ['fade'] },
  })
})
it('collects only id and version for an empty plugin', () => {
  expect(register({ id: 'x', setup() {} }, '1')).toEqual({
    ok: true,
    issues: [],
    schemas: { id: 'x', version: '1' },
  })
})
it('ignores registrations after setup returns and creates a fresh api for each collection', async () => {
  const apis: PluginApi[] = []
  const definition = {
    id: 'x',
    setup(api: PluginApi) {
      apis.push(api)
      void Promise.resolve().then(() => api.motion('later', {}))
    },
  }
  const first = register(definition, '1')
  const second = register(definition, '1')
  apis[0]?.command('late', {})
  await Promise.resolve()
  expect(first).toEqual({ ok: true, issues: [], schemas: { id: 'x', version: '1' } })
  expect(second).toEqual(first)
  expect(apis[0]).not.toBe(apis[1])
})
it.each(['command', 'modifier', 'tag', 'motion', 'transition', 'fn'] as const)(
  'returns a structured problem for duplicate %s registrations',
  (registry) => {
    const result = register(
      {
        id: 'x',
        setup(api) {
          const register = () => {
            switch (registry) {
              case 'command':
                api.command('same', {})
                break
              case 'modifier':
                api.modifier('same', { arg: 'none' })
                break
              case 'tag':
                api.tag('same', { paired: true })
                break
              case 'motion':
                api.motion('same', {})
                break
              case 'transition':
                api.transition('same', {})
                break
              case 'fn':
                api.fn('same', { minArgs: 0, call() {} })
                break
            }
          }
          register()
          register()
        },
      },
      '1',
    )
    expect(result).toEqual({ ok: false, problem: { kind: 'duplicate', registry, name: 'same' } })
  },
)
it('preserves the structured message when setup throws', () => {
  expect(
    register(
      {
        id: 'x',
        setup() {
          throw new Error('broken')
        },
      },
      '1',
    ),
  ).toEqual({ ok: false, problem: { kind: 'setup-threw', message: 'broken' } })
})
it('rejects async results and custom thenables, consumes rejections and closes registration', async () => {
  const result = register(
    {
      id: 'x',
      async setup(api) {
        await Promise.resolve()
        api.command('late', {})
        throw new Error('rejected')
      },
    },
    '1',
  )
  expect(result).toEqual({ ok: false, problem: { kind: 'async-setup' } })
  let consumed = false
  expect(
    register(
      {
        id: 'x',
        setup() {
          return {
            // biome-ignore lint/suspicious/noThenProperty: Deliberately exercise rejection of custom thenables.
            then(_resolve: unknown, reject: (error: Error) => void) {
              consumed = true
              reject(new Error('custom'))
            },
          }
        },
      },
      '1',
    ),
  ).toEqual({ ok: false, problem: { kind: 'async-setup' } })
  await Promise.resolve()
  await Promise.resolve()
  expect(consumed).toBe(true)
})

it('keeps special registration names as own data properties without changing the prototype', () => {
  const result = register(
    {
      id: 'safe',
      setup(api) {
        api.command('__proto__', {})
        api.modifier('__proto__', { arg: 'none' })
        api.tag('__proto__', { paired: true })
        api.fn('__proto__', { minArgs: 0, call() {} })
      },
    },
    '1.0.0',
  )
  if (!result.ok) throw new Error('collection failed')
  for (const registry of [
    result.schemas.commands,
    result.schemas.modifiers,
    result.schemas.tags,
    result.schemas.functions,
  ]) {
    expect(Object.getPrototypeOf(registry)).toBe(Object.prototype)
    expect(Object.keys(registry ?? {})).toEqual(['__proto__'])
  }
})

it('projects function effects during collection and validates them through registry problems', () => {
  const result = register(
    {
      id: 'effect',
      setup(api) {
        api.fn('write', { minArgs: 0, effect: 'write', call: () => null })
        api.fn('random', { minArgs: 0, effect: 'random', call: () => 0 })
        api.fn('bad', { minArgs: 0, effect: 'bad' as FunctionSchema['effect'], call: () => null })
      },
    },
    '1',
  )
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.schemas.functions).toEqual({
    write: { minArgs: 0, effect: 'write' },
    random: { minArgs: 0, effect: 'random' },
    bad: { minArgs: 0, effect: 'bad' },
  })
  expect(createRegistry([result.schemas]).problems).toEqual([
    {
      code: 'HS2148',
      plugin: 'effect',
      message: 'Plugin function effect.random shadows built-in function random',
    },
    {
      code: 'HS2145',
      plugin: 'effect',
      message: 'Function effect.bad effect must be read, random, or write',
    },
  ])
})

it('projects default and waits while excluding lifecycle functions from the schema', () => {
  const collected = register(
    {
      id: 'p',
      setup(api) {
        api.command('c', {
          waits: false,
          args: { a: { type: 'any', default: { nested: [1, true, null] } } },
          run: (c) => c.done(),
          mount() {},
        })
      },
    },
    '1',
  )
  expect(collected).toEqual({
    ok: true,
    issues: [],
    schemas: {
      id: 'p',
      version: '1',
      commands: {
        c: { waits: false, args: { a: { type: 'any', default: { nested: [1, true, null] } } } },
      },
    },
  })
  if (collected.ok) expect(createRegistry([collected.schemas]).problems).toEqual([])
})
it.each([NaN, Infinity, () => {}, { nested: undefined }, new Date(), [undefined]])(
  'reports non-JSON default %j as a registry problem in case %#',
  (bad) => {
    const collected = register(
      {
        id: 'p',
        setup(api) {
          api.command('c', { args: { a: { type: 'any', default: bad as never } } })
        },
      },
      '1',
    )
    expect(collected.ok).toBe(true)
    if (collected.ok)
      expect(createRegistry([collected.schemas]).problems.map((p) => p.code)).toEqual(['HS2146'])
  },
)
it.each([null, 'true', 0, {}, []])('reports non-boolean waits %j as a registry problem', (bad) => {
  const collected = register(
    {
      id: 'p',
      setup(api) {
        api.command('c', { waits: bad as never })
      },
    },
    '1',
  )
  if (collected.ok)
    expect(createRegistry([collected.schemas]).problems.map((p) => p.code)).toEqual(['HS2147'])
})
it('validates defaults in nested parameters, return values, events and tags', () => {
  const bad = { type: 'any' as const, default: Infinity }
  const registry = createRegistry([
    {
      id: 'p',
      version: '1',
      commands: {
        c: { args: { a: { type: 'list', of: bad } }, returns: bad, events: { e: { args: [bad] } } },
      },
      tags: { t: { paired: false, arg: bad } },
    },
  ])
  expect(registry.problems.map((p) => p.code)).toEqual(Array(4).fill('HS2146'))
})

it.each(['foreground', 'yieldable'] as const)(
  'preserves boolean values in the %s schema and includes the field name in HS2147',
  (field) => {
    for (const flag of [true, false, 'yes', 0, null]) {
      const collected = register(
        {
          id: 'p',
          setup(api) {
            api.command('c', { [field]: flag as boolean })
          },
        },
        '1',
      )
      expect(collected.ok).toBe(true)
      if (!collected.ok) continue
      expect(collected.schemas.commands?.c?.[field]).toBe(flag)
      const problems = createRegistry([collected.schemas]).problems
      if (typeof flag === 'boolean') expect(problems).toEqual([])
      else
        expect(problems).toEqual([
          { code: 'HS2147', message: `Command p.c ${field} must be a boolean`, plugin: 'p' },
        ])
    }
  },
)

it('preserves projected runtime hooks and functions, binds this to the definition and restores identity on return or throw', () => {
  const host = createPluginHost()
  const observed: unknown[] = []
  const def = {
    waits: true,
    run() {
      observed.push(this, actingPlugin())
      throw new Error('failure')
    },
    wake() {
      return undefined
    },
    cancel() {},
    mount() {},
    unmount() {},
  }
  const fn = {
    minArgs: 0,
    call() {
      observed.push(this, actingPlugin())
      return null
    },
  }
  const result = host.register(
    {
      id: 'p',
      setup(api) {
        api.command('c', def)
        api.fn('f', fn)
      },
    },
    { version: '1' },
  )
  expect(result).toEqual({
    ok: true,
    issues: [],
    schemas: {
      id: 'p',
      version: '1',
      commands: { c: { waits: true } },
      functions: { f: { minArgs: 0 } },
    },
  })
  const runtime = host.runtime()
  expect(Object.keys(runtime.commands['p.c'] ?? {})).toEqual([
    'waits',
    'run',
    'wake',
    'cancel',
    'mount',
    'unmount',
  ])
  expect(runtime.commands['p.c']?.run).not.toBe(def.run)
  expect(() => runtime.commands['p.c']?.run?.({} as never)).toThrow('failure')
  runtime.functions.f?.call({} as never)
  expect(observed).toEqual([def, 'p', fn, 'p'])
  expect(actingPlugin()).toBeUndefined()
})
it.each(['run', 'wake', 'cancel', 'mount', 'unmount', 'prompt'] as const)(
  'rejects a non-function %s lifecycle member',
  (key) => {
    for (const value of [undefined, null, 3]) {
      expect(
        register(
          {
            id: 'room',
            setup(api) {
              api.command('c', { foreground: true, [key]: value } as never)
            },
          },
          '1',
        ),
      ).toEqual({
        ok: false,
        problem: {
          kind: 'invalid',
          registry: 'command',
          name: 'c',
          reason: `${key} must be a function`,
        },
      })
    }
  },
)
it.each([undefined, false, true, 'true', 1])(
  'requires foreground to be exactly true when prompt is defined with value %j',
  (foreground) => {
    const host = createPluginHost()
    const result = host.register(
      {
        id: 'p',
        setup(api) {
          api.command('c', {
            ...(foreground === undefined ? {} : { foreground: foreground as boolean }),
            prompt: () => ({ kind: 'test' }),
          })
        },
      },
      { version: '1' },
    )
    if (foreground === true) {
      expect(result).toMatchObject({ ok: true, schemas: { commands: { c: { foreground: true } } } })
      expect(host.runtime().commands['p.c']?.prompt).toBeTypeOf('function')
    } else {
      expect(result).toEqual({
        ok: false,
        problem: {
          kind: 'invalid',
          registry: 'command',
          name: 'c',
          reason: 'prompt requires foreground to be true',
        },
      })
      expect(host.runtime().commands).toEqual({})
    }
  },
)
it.each([
  ['fn', (api: PluginApi) => api.fn('bad', { minArgs: 0 } as never)],
  ...['foo', 'room.a.b', 'room.'].map(
    (name) => ['slice', (api: PluginApi) => api.slice(name, { initial: null })] as const,
  ),
  ...[undefined, Infinity, new Date(), { a: undefined }].map(
    (initial) => ['slice', (api: PluginApi) => api.slice('room', { initial } as never)] as const,
  ),
  ...[null, [], 1, () => {}].map(
    (value) => ['provide', (api: PluginApi) => api.provide('bad', value as object)] as const,
  ),
] as const)('rejects invalid %s registration in case %#', (registry, setup) => {
  expect(register({ id: 'room', setup }, '1')).toMatchObject({
    ok: false,
    problem: { kind: 'invalid', registry },
  })
})
it.each(['slice', 'provide'] as const)('rejects a duplicate %s registration', (registry) => {
  const host = createPluginHost()
  expect(
    host.register(
      {
        id: 'p',
        setup(api) {
          for (let i = 0; i < 2; i++) {
            if (registry === 'slice') api.slice('p', { initial: null })
            else api.provide('p', {})
          }
        },
      },
      { version: '1', provides: ['p'] },
    ),
  ).toEqual({ ok: false, problem: { kind: 'duplicate', registry, name: 'p' } })
})
it.each([false, true])(
  'attempts each plugin id only once regardless of success or failure in case %s',
  (fails) => {
    const host = createPluginHost()
    const setup = vi.fn(() => {
      if (fails) throw new Error('fail')
    })
    host.register({ id: 'p', setup }, { version: '1' })
    expect(host.register({ id: 'p', setup }, { version: '2' })).toEqual({
      ok: false,
      problem: { kind: 'duplicate-plugin' },
    })
    expect(setup).toHaveBeenCalledTimes(1)
  },
)
it('rolls back all registrations and services on failure so later plugins can provide the same service', () => {
  const host = createPluginHost()
  host.register(
    {
      id: 'bad',
      setup(api) {
        api.provide('s', {})
        api.command('c', {})
        api.fn('f', { minArgs: 0, call() {} })
        api.slice('bad', { initial: 1 })
        throw new Error('bad')
      },
    },
    { version: '1', provides: ['s'] },
  )
  expect(
    host.register(
      {
        id: 'next',
        setup(api) {
          expect(api.useOptional('s')).toBeUndefined()
          api.provide('s', {})
        },
      },
      { version: '2', provides: ['s'] },
    ),
  ).toMatchObject({ ok: true, issues: [] })
  expect(host.runtime()).toEqual({
    commands: {},
    functions: {},
    slices: {},
    plugins: { next: '2' },
    slots: {},
    views: {},
    settings: {},
    motions: {},
  })
})
it('omits all cross-plugin function name collisions and keeps unique functions and special names', () => {
  const host = createPluginHost()
  for (const id of ['a', 'b', '__proto__'])
    host.register(
      {
        id,
        setup(api) {
          api.fn('shared', { minArgs: 0, call() {} })
          api.fn(id, { minArgs: 0, call() {} })
        },
      },
      { version: '1' },
    )
  const runtime = host.runtime()
  expect(Object.keys(runtime.functions)).toEqual(['a', 'b', '__proto__'])
  expect(Object.keys(runtime.plugins)).toEqual(['a', 'b', '__proto__'])
  expect(Object.getPrototypeOf(runtime.functions)).toBe(Object.prototype)
})
it('binds service methods to the original object, copies enumerable keys and freezes the service for dependent consumers', () => {
  const host = createPluginHost()
  const symbol = Symbol('method')
  const nested = {}
  const original = {
    nested,
    method() {
      return [this, actingPlugin()]
    },
    [symbol]() {
      return actingPlugin()
    },
  }
  host.register(
    {
      id: 'p',
      setup(api) {
        api.provide('s', original)
      },
    },
    { version: '1', provides: ['s'] },
  )
  expect(
    host.register(
      {
        id: 'c',
        setup(api) {
          const service = api.use<typeof original>('s')
          expect(service).not.toBe(original)
          expect(Object.isFrozen(service)).toBe(true)
          expect(service.nested).toBe(nested)
          expect(service.method()).toEqual([original, 'p'])
          expect(service[symbol]()).toBe('p')
          expect(actingPlugin()).toBeUndefined()
          expect(api.useOptional('s')).toBe(service)
        },
      },
      { version: '1', dependsOn: ['p'] },
    ),
  ).toMatchObject({ ok: true, issues: [] })
})
it('lists service problems in order with missing providers last and allows placeholder property reads', () => {
  const host = createPluginHost()
  host.register(
    {
      id: 'p',
      setup(api) {
        api.provide('s', {})
      },
    },
    { version: '1', provides: ['s'] },
  )
  const result = host.register(
    {
      id: 'c',
      setup(api) {
        api.provide('extra', {})
        api.provide('s', {})
        const missing = api.use<{ method(): void }>('missing')
        expect(Object.isFrozen(missing)).toBe(true)
        const { method } = missing
        expect(() => method()).toThrowError(new RuntimeError('HS6042', { service: 'missing' }))
        expect(() => api.use<{ method(): void }>('s').method()).toThrowError(
          new RuntimeError('HS6042', { service: 's' }),
        )
        expect(api.useOptional('missing')).toBeUndefined()
        expect(api.useOptional('s')).toBeUndefined()
      },
    },
    { version: '1', provides: ['unprovided', 's'] },
  )
  expect(result).toMatchObject({
    ok: true,
    issues: [
      { kind: 'undeclared-provide', service: 'extra' },
      { kind: 'duplicate-provider', service: 's', provider: 'p' },
      { kind: 'missing', service: 'missing' },
      { kind: 'undeclared-use', service: 's', provider: 'p' },
      { kind: 'undeclared-use', service: 's', provider: 'p' },
      { kind: 'not-provided', service: 'unprovided' },
      { kind: 'not-provided', service: 's' },
    ],
  })
})
it('allows optional dependencies to use services without satisfying a required use', () => {
  const host = createPluginHost()
  host.register(
    {
      id: 'p',
      setup(api) {
        api.provide('s', {})
      },
    },
    { version: '1', provides: ['s'] },
  )
  expect(
    host.register(
      {
        id: 'c',
        setup(api) {
          expect(api.useOptional('s')).toEqual({})
          api.use('s')
        },
      },
      { version: '1', optionalDependsOn: ['p'] },
    ),
  ).toMatchObject({ ok: true, issues: [{ kind: 'undeclared-use', service: 's', provider: 'p' }] })
})
it('builds the runtime once, closes registration, freezes maps and entries and deep-copies and freezes initial slice values', () => {
  const host = createPluginHost()
  const initial = { values: [1] }
  host.register(
    {
      id: 'p',
      setup(api) {
        api.slice('p.history', { initial })
        api.command('c', {})
        api.fn('f', { minArgs: 0, call() {} })
      },
    },
    { version: '1' },
  )
  initial.values.push(2)
  const runtime = host.runtime()
  expect(runtime).toBe(host.runtime())
  expect(() => host.register({ id: 'q', setup() {} }, { version: '1' })).toThrow('Cannot register')
  for (const value of [
    runtime,
    ...Object.values(runtime),
    runtime.commands['p.c'],
    runtime.functions.f,
    runtime.slices['p.history'],
    runtime.slices['p.history']?.initial,
  ])
    expect(Object.isFrozen(value)).toBe(true)
  expect(runtime.slices['p.history']).toEqual({ initial: { values: [1] }, owner: 'p' })
  expect(
    Object.isFrozen((runtime.slices['p.history']?.initial as typeof initial | undefined)?.values),
  ).toBe(true)
})
