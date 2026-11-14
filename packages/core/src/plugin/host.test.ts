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

it('结构识别插件定义而不依赖品牌或实例', () => {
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
it('只执行一次，空类别省略，字段递归投影且与定义隔离', () => {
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
it('动作和转场只保留名字并保留注册顺序', () => {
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
it('空插件只含 id 和 version', () => {
  expect(register({ id: 'x', setup() {} }, '1')).toEqual({
    ok: true,
    issues: [],
    schemas: { id: 'x', version: '1' },
  })
})
it('setup 返回之后的注册被忽略，每次收集都有新 api', async () => {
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
  '重复 %s 注册返回结构化问题',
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
it('setup 抛出保留结构化消息', () => {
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
it('拒绝异步和自定义 thenable，消费拒绝并关闭注册窗口', async () => {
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

it('特殊注册名作为自身数据属性保留而不改变原型', () => {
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

it('函数效果经过收集投影并由现有注册表问题机制校验', () => {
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

it('default 与 waits 投影保留，生命周期函数不会进入 schema', () => {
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
  '非 JSON default 通过注册表问题报告：%j',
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
it.each([null, 'true', 0, {}, []])('非布尔 waits 通过注册表问题报告：%j', (bad) => {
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
it('嵌套参数、返回值、事件和标签的 default 都被验证', () => {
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
  '%s schema 投影保留布尔值并使用带字段名的 HS2147',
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

it('运行时生命周期和函数保留投影并以定义为 this，身份在返回及异常后恢复', () => {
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
  '生命周期 %s 存在但非函数时拒绝',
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
  '定义 prompt 时 foreground 必须严格为 true：%s',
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
] as const)('非法 %s 注册失败', (registry, setup) => {
  expect(register({ id: 'room', setup }, '1')).toMatchObject({
    ok: false,
    problem: { kind: 'invalid', registry },
  })
})
it.each(['slice', 'provide'] as const)('重复 %s 注册失败', (registry) => {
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
it.each([false, true])('成功或失败的插件 id 都只尝试一次：%s', (fails) => {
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
})
it('失败撤回所有注册和服务，之后的插件可以提供同名服务', () => {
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
it('跨插件重名函数全部省略，单独函数和特殊名字保留', () => {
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
it('服务方法以原对象为 this，枚举键复制且服务冻结，依赖消费者可以读取', () => {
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
it('服务问题按发生顺序列出，未提供的声明放在末尾，占位属性读取不抛出', () => {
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
it('可选依赖可使用服务但不满足必需 use', () => {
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
it('运行时仅构建一次且关闭注册，映射及条目冻结，切片初值深复制冻结', () => {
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
