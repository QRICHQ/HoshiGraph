import { isDraft } from 'immer'
import { expect, it } from 'vitest'
import type { JsonObject } from './state'
import { end, lit, loadVm, node, options, program, set } from './test-support'
import { Vm } from './vm'

it.each([1500, 3000])('循环读取 %i 行 data 时遍历次数只随表大小增长', (size) => {
  for (const dev of [false, true]) {
    let enumerations = 0
    const table = Array.from(
      { length: size },
      (_, value) =>
        new Proxy(
          { value },
          {
            ownKeys(target) {
              enumerations++
              return Reflect.ownKeys(target)
            },
          },
        ),
    )
    const ir = program(
      [
        node(
          'loop',
          'core.for',
          { variable: lit('i'), iterable: lit(table.map((_, i) => i)) },
          {
            body: [
              set(
                'read',
                'total',
                {
                  member: {
                    index: { var: 'table', scope: 'data' },
                    at: { var: 'i', scope: 'local' },
                  },
                  name: 'value',
                },
                '+=',
              ),
            ],
          },
        ),
        end,
      ],
      { total: 0 },
    )
    const vm = Vm.start(options(ir, {}, { dev, data: { table } }))
    expect(vm.diagnostic).toBeUndefined()
    expect(vm.status).toBe('ended')
    expect(vm.state.vars.total).toBe((size * (size - 1)) / 2)
    // Includes the one-time freeze. A per-read copy or full freeze walk exceeds this by orders of magnitude.
    expect(enumerations).toBeLessThanOrEqual(dev ? size * 8 : 0)
    expect(Object.isFrozen(table)).toBe(dev)
  }
})
it('data 在启动和恢复构造时冻结一次，读取保持对象身份', () => {
  const table = [{ value: 1 }]
  const opts = options(
    program([node('park', 'p.cmd', { table: { expr: { var: 'table', scope: 'data' } } }), end]),
    {
      'p.cmd': {
        run(c) {
          expect(c.args.table).toBe(table)
          return c.park(null)
        },
      },
    },
    { data: { table } },
  )
  const vm = Vm.start(opts)
  expect(vm.diagnostic).toBeUndefined()
  expect(Object.isFrozen(opts.data)).toBe(true)
  expect(Object.isFrozen(table[0])).toBe(true)
  const restoredData = { table: [{ value: 1 }] }
  loadVm({ ...opts, data: restoredData }, vm.save())
  expect(Object.isFrozen(restoredData.table[0])).toBe(true)
})
it('读取未改变量保持共享，修改后的视图不是 draft 且不能修改工作副本', () => {
  let shared: unknown
  const vm = Vm.start(
    options(program([node('park', 'p.cmd'), end], { nested: { n: 1 } }), {
      'p.cmd': {
        run: (c) => c.park(null),
        wake(c) {
          expect(c.vars.nested).toBe(shared)
          c.update('vars', (vars) => {
            vars.nested = { n: 2 }
          })
          const read = c.vars.nested as JsonObject
          expect(isDraft(read)).toBe(false)
          expect(Object.isFrozen(read)).toBe(true)
          expect(() => {
            read.n = 99
          }).toThrow()
          c.update('vars', (vars) => {
            const nested = vars.nested as JsonObject
            nested.n = 3
          })
          expect((c.vars.nested as JsonObject).n).toBe(3)
          return c.done()
        },
      },
    }),
  )
  shared = vm.state.vars.nested
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.state.vars.nested).toEqual({ n: 3 })
  expect(shared).toEqual({ n: 1 })
})
it('保存的对象参数在 wake 中也不泄漏嵌套 draft', () => {
  const vm = Vm.start(
    options(program([node('park', 'p.cmd', { object: lit({ nested: [1] }) }), end]), {
      'p.cmd': {
        run: (c) => c.park(null),
        wake(c) {
          const object = c.args.object as { nested: number[] }
          expect(isDraft(object)).toBe(false)
          expect(isDraft(object.nested)).toBe(false)
          expect(Object.isFrozen(object.nested)).toBe(true)
          expect(() => object.nested.push(2)).toThrow()
          return c.done()
        },
      },
    }),
  )
  vm.input({ kind: 'go' })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.status).toBe('ended')
})
