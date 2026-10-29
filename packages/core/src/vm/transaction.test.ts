import { Immer } from 'immer'
import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import { compiled, end, node, options, program } from './test-support'
import { Vm } from './vm'

const protoKey = '__proto__'
const constructorKey: string = 'constructor'

it.each([true, false])('Immer 空原型、constructor、冻结和结构共享：dev=%s', (dev) => {
  const immer = new Immer({ autoFreeze: dev })
  const base: Record<string, { n: number }> = Object.assign(
    Object.create(null),
    JSON.parse('{"__proto__":{"n":1},"constructor":{"n":1},"stable":{"n":0}}'),
  )
  const next = immer.produce(base, (draft: typeof base) => {
    const proto = draft[protoKey]
    if (proto) proto.n++
    const ctor = draft[constructorKey]
    if (ctor) ctor.n++
  })
  expect(Object.getPrototypeOf(next)).toBeNull()
  expect(next[protoKey]?.n).toBe(2)
  expect(base[protoKey]?.n).toBe(1)
  expect(next.stable).toBe(base.stable)
  expect(Object.isFrozen(next)).toBe(dev)
  const restored: typeof base = JSON.parse(JSON.stringify(next))
  const nested = immer.produce(restored, (draft: typeof restored) => {
    const proto = draft[protoKey]
    if (proto) proto.n++
    delete draft[constructorKey]
  })
  expect(nested[protoKey]?.n).toBe(3)
  expect(Object.hasOwn(nested, 'constructor')).toBe(false)
})
it('脚本 __proto__ 根与路径赋值经历 JSON 恢复仍作为普通键', () => {
  const ir = compiled(
    '@state\n    __proto__ = 0\n    constructor = 0\n@persistent\n    endings = {}\n# start\n$ __proto__ = 1\n$ constructor = 1\n暂停\n$ __proto__ += 1\n$ endings["__proto__"] = true\n@end',
  )
  const opts = options(ir, { 'vn.say': { run: (c) => c.park(null) } })
  const vm = Vm.start(opts)
  const restored = Vm.resume(opts, JSON.parse(JSON.stringify(vm.snapshot())))
  restored.input({ kind: 'go' })
  restored.advance(0)
  expect(restored.diagnostic).toBeUndefined()
  expect(restored.status).toBe('ended')
  expect(Object.hasOwn(restored.state.vars, '__proto__')).toBe(true)
  expect(restored.state.vars[protoKey]).toBe(2)
  expect(Object.hasOwn(restored.persistent.vars.endings as object, '__proto__')).toBe(true)
  expect(JSON.stringify(restored.persistent.vars.endings)).toBe('{"__proto__":true}')
})
it.each([true, false])('插件直接替换 __proto__ 报 HS6，事务与原型保持原状：dev=%s', (dev) => {
  const commands: Record<string, CommandDefinition> = {
    'p.cmd': {
      run(c) {
        c.update('vars', (v) => {
          v.other = 1
          v[protoKey] = { changed: true }
        })
        return c.done()
      },
    },
  }
  const state = JSON.parse('{"__proto__":{"n":1},"other":0}')
  const vm = Vm.start(options(program([node('p', 'p.cmd'), end], state), commands, { dev }))
  expect(vm.status).toBe('halted')
  expect(vm.diagnostic?.code).toBe('HS6021')
  expect(vm.diagnostic?.message).toContain('Object.setPrototypeOf')
  expect(vm.state.vars).toEqual(state)
  expect(Object.getPrototypeOf(vm.state.vars)).toBe(Object.prototype)
})
it('切片、局部变量和块 id 的 __proto__ 内部写入安全', () => {
  const ir = program([
    node('__proto__', 'p.block', {}, { result: '__proto__', body: [] }),
    node('check', 'p.check'),
    end,
  ])
  const commands: Record<string, CommandDefinition> = {
    'p.block': {
      body: 'script',
      run(c) {
        c.update('block', () => ({ n: 1 }))
        c.update('__proto__', () => ({ n: 2 }))
        return c.enterBody()
      },
      wake: (c) => c.done(3),
    },
    'p.check': {
      run(c) {
        expect(c.slice('__proto__')).toEqual({ n: 2 })
        return c.park(null)
      },
    },
  }
  const vm = Vm.start(options(ir, commands, { slices: JSON.parse('{"__proto__":{"initial":{}}}') }))
  expect(vm.diagnostic).toBeUndefined()
  expect(Object.hasOwn(vm.state.blocks, '__proto__')).toBe(true)
  expect(vm.state.blocks[protoKey]?.state).toEqual({ n: 1 })
  expect(vm.state.fibers[0]?.frames[0]?.locals[protoKey]).toBe(3)
})
it('更新保留未改子树共享，旧快照不受后续更新影响', () => {
  const commands: Record<string, CommandDefinition> = {
    'p.cmd': {
      run: (c) => c.park(null),
      wake(c) {
        c.update('vars', (v) => {
          v.n = 2
        })
        return c.park(null)
      },
    },
  }
  const vm = Vm.start(
    options(program([node('p', 'p.cmd'), end], { n: 1, stable: { x: 1 } }), commands),
  )
  const old = vm.snapshot()
  vm.input({ kind: 'x' })
  vm.advance(0)
  expect(old.state.vars.n).toBe(1)
  expect(vm.state.vars.n).toBe(2)
  expect(vm.state.vars.stable).toBe(old.state.vars.stable)
})
it('空原型变量通过 ctx.update 和 JSON 存读档后保留数据', () => {
  const vars = Object.assign(
    Object.create(null),
    JSON.parse('{"__proto__":{"n":1},"constructor":{"n":2}}'),
  )
  const commands: Record<string, CommandDefinition> = {
    'p.cmd': {
      run: (c) => c.park(null),
      wake(c) {
        c.update('vars', (v) => {
          const child = v[protoKey]
          if (child && typeof child === 'object' && !Array.isArray(child))
            child.n = Number(child.n) + 1
        })
        return c.park(null)
      },
    },
  }
  const opts = options(program([node('p', 'p.cmd'), end], vars), commands)
  const vm = Vm.start(opts)
  vm.input({ kind: 'go' })
  vm.advance(0)
  const restored = Vm.resume(opts, JSON.parse(JSON.stringify(vm.snapshot())))
  restored.input({ kind: 'go' })
  restored.advance(0)
  expect(restored.diagnostic).toBeUndefined()
  expect(restored.state.vars[protoKey]).toEqual({ n: 3 })
  expect(restored.state.vars[constructorKey]).toEqual({ n: 2 })
})
