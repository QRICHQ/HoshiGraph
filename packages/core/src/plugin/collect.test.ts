import { createRegistry, type FunctionSchema } from '@hoshigraph/script'
import { expect, it, vi } from 'vitest'
import { collectSchemas } from './collect'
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
  const result = collectSchemas({ id: 'x', setup }, '1.0.0')
  expect(setup).toHaveBeenCalledTimes(1)
  if (!result.ok) throw new Error('collection failed')
  expect(result.schemas).toEqual({
    id: 'x',
    version: '1.0.0',
    commands: {
      z: {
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
    collectSchemas(
      {
        id: 'x',
        setup(api) {
          api.motion('z', { call() {} })
          api.motion('a', {})
          api.transition('fade', {})
        },
      },
      '1',
    ),
  ).toEqual({
    ok: true,
    schemas: { id: 'x', version: '1', motions: ['z', 'a'], transitions: ['fade'] },
  })
})
it('空插件只含 id 和 version', () => {
  expect(collectSchemas({ id: 'x', setup() {} }, '1')).toEqual({
    ok: true,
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
  const first = collectSchemas(definition, '1')
  const second = collectSchemas(definition, '1')
  apis[0]?.command('late', {})
  await Promise.resolve()
  expect(first).toEqual({ ok: true, schemas: { id: 'x', version: '1' } })
  expect(second).toEqual(first)
  expect(apis[0]).not.toBe(apis[1])
})
it.each(['command', 'modifier', 'tag', 'motion', 'transition', 'fn'] as const)(
  '重复 %s 注册返回结构化问题',
  (registry) => {
    const result = collectSchemas(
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
    collectSchemas(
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
  const result = collectSchemas(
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
    collectSchemas(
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
  const result = collectSchemas(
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
  const result = collectSchemas(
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
      code: 'HS2145',
      plugin: 'effect',
      message: 'Function effect.bad effect must be read, random, or write',
    },
  ])
})

it('default 与 waits 投影保留，生命周期函数不会进入 schema', () => {
  const collected = collectSchemas(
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
    const collected = collectSchemas(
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
  const collected = collectSchemas(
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
      const collected = collectSchemas(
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
