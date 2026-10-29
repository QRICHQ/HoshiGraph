import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import { compiled, end, lit, node, options, program, set } from './test-support'
import { Vm } from './vm'

it('赋值、复合赋值、持久赋值和 write 函数共享事务', () => {
  const ir = compiled(
    '@state\n    x = [1, 2]\n@persistent\n    endings = {}\n# start\n$ x[0] += 3\n$ endings["good"] = true\n$ give("lamp")\n@end',
  )
  const vm = Vm.start(
    options(
      ir,
      {},
      {
        functions: {
          give: {
            minArgs: 1,
            effect: 'write',
            call(ctx, item) {
              ctx.update('vars', (v) => {
                v.item = item ?? null
              })
              return null
            },
          },
        },
      },
    ),
  )
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.status).toBe('ended')
  expect(vm.state.vars).toEqual({ x: [4, 2], item: 'lamp' })
  expect(vm.persistent.vars.endings).toEqual({ good: true })
})
it('赋值下标先于右侧且复合目标只读一次', () => {
  const ir = compiled('@state\n    x = [1, 2]\n# start\n$ x[randint(0, 0)] += len([1, 2])\n@end')
  const vm = Vm.start(options(ir))
  expect(vm.state.vars.x).toEqual([3, 2])
  expect(vm.state.rng.counter).toBe(1)
})
it.each([
  [0, 3],
  [1, 2],
  [2, 1],
])('if/elif/else 选择分支：%i', (input, expected) => {
  const ir = compiled(
    `@state\n    x = ${input}\n    result = 0\n# start\n@if x == 2\n    $ result = 1\n@elif x == 1\n    $ result = 2\n@else\n    $ result = 3\n@end`,
  )
  expect(Vm.start(options(ir)).state.vars.result).toBe(expected)
})
it.each(['structure', 'wildcard', 'condition', 'none'])(
  'match 支持结构相等、通配、条件和无匹配：%s',
  (mode) => {
    const items = [
      {
        id: 'first',
        label: lit({ x: [1] }),
        mods: [{ name: 'if', arg: { lit: mode !== 'condition' } }],
        body: [set('one', 'n', { lit: 1 })],
        src: end.src,
      },
      ...(mode === 'none'
        ? []
        : [
            {
              id: 'fallback',
              label: { wildcard: true as const },
              body: [set('two', 'n', { lit: 2 })],
              src: end.src,
            },
          ]),
    ]
    const vm = Vm.start(
      options(
        program(
          [
            node(
              'match',
              'core.match',
              { value: lit(mode === 'wildcard' || mode === 'none' ? 3 : { x: [1] }) },
              { items },
            ),
            end,
          ],
          { n: 0 },
        ),
      ),
    )
    expect(vm.diagnostic).toBeUndefined()
    expect(vm.state.vars.n).toBe(mode === 'structure' ? 1 : mode === 'none' ? 0 : 2)
  },
)
it('for 快照不受循环体修改集合影响并在限制内完成', () => {
  const ir = compiled(
    '@state\n    xs = [1, 2, 3]\n    total = 0\n# start\n@for x in xs\n    $ xs = [9]\n    $ total += x\n@end',
  )
  const vm = Vm.start(options(ir, {}, { stepLimit: 20 }))
  expect(vm.status).toBe('ended')
  expect(vm.state.vars.total).toBe(6)
})
it.each([[], 1])('for 空数组跳过，非数组报错：%j', (items) => {
  const vm = Vm.start(
    options(
      program(
        [
          node(
            'for',
            'core.for',
            { variable: lit('x'), iterable: lit(items) },
            { body: [set('bad', 'n', { lit: 1 })] },
          ),
          end,
        ],
        { n: 0 },
      ),
    ),
  )
  expect(vm.state.vars.n).toBe(0)
  expect(vm.status).toBe(Array.isArray(items) ? 'ended' : 'halted')
  if (!Array.isArray(items)) expect(vm.diagnostic?.code).toBe('HS6029')
})
it.each(['break', 'continue'])('循环的 %s 穿过插件块时取消块', (control) => {
  const cancelled: string[] = []
  const block = node('block', 'p.block', {}, { body: [node('control', `core.${control}`)] })
  const vm = Vm.start(
    options(
      program(
        [
          node(
            'for',
            'core.for',
            { variable: lit('i'), iterable: lit([1, 2, 3]) },
            {
              body: [
                set('inc', 'n', { lit: 1 }, '+='),
                block,
                set('unreachable', 'n', { lit: 100 }, '+='),
              ],
            },
          ),
          end,
        ],
        { n: 0 },
      ),
      {
        'p.block': {
          body: 'script',
          run: (c) => c.enterBody(),
          cancel(_c, _d, reason) {
            cancelled.push(reason)
          },
        },
      },
    ),
  )
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.state.vars.n).toBe(control === 'break' ? 1 : 3)
  expect(cancelled).toEqual(Array(control === 'break' ? 1 : 3).fill('break'))
})
it.each([false, true])('静态或动态跳转保留调用者并清空当前局部变量：%s', (dynamic) => {
  const ir = compiled(
    '@state\n    n = 0\n# start\n@call helper("arg")\n$ n += 1\n@end\n# helper(x)\n-> other\n# other\n$ n += 10',
  )
  if (dynamic) {
    const jump = ir.labels.helper?.body[0]
    if (jump) jump.args.target = { expr: { lit: 'other' } }
  }
  const vm = Vm.start(options(ir))
  expect(vm.status).toBe('ended')
  expect(vm.state.vars.n).toBe(11)
})
it.each([lit('missing'), { expr: { lit: 3 } }])('非法跳转目标报错：%j', (target) => {
  expect(Vm.start(options(program([node('jump', 'core.jump', { target })]))).diagnostic?.code).toBe(
    'HS6018',
  )
})
it('嵌套调用参数绑定、隐式返回与参数数量错误', () => {
  const ir = compiled(
    '@state\n    n = 0\n# start\n@call a(3)\n@end\n# a(x)\n@call b($(x))\n$ n += x\n# b(y)\n$ n += y',
  )
  expect(Vm.start(options(ir)).state.vars.n).toBe(6)
  const start = ir.labels.start?.body[0]
  if (start) start.args.args = { list: [] }
  expect(Vm.start(options(ir)).diagnostic?.code).toBe('HS6028')
})
function nestedJump(commands: Record<string, CommandDefinition>): Vm {
  const target = { name: 'target', params: [], body: [node('stop', 'p.park'), end], src: end.src }
  return Vm.start(
    options(
      program(
        [
          node(
            'outer',
            'p.outer',
            {},
            {
              body: [
                node(
                  'inner',
                  'p.inner',
                  {},
                  { body: [node('jump', 'core.jump', { target: lit('target') })] },
                ),
              ],
            },
          ),
          end,
        ],
        { n: 0 },
        { target },
      ),
      { 'p.park': { run: (c) => c.park(null) }, ...commands },
    ),
  )
}
it('跳出嵌套块先由内向外 cancel，再在提交后由内向外 unmount', () => {
  const trace: string[] = []
  const commands = Object.fromEntries(
    ['outer', 'inner'].map((name) => [
      `p.${name}`,
      {
        body: 'script',
        run: (c: import('../plugin/types').CommandContext) => c.enterBody(),
        cancel(c: import('../plugin/types').CommandContext) {
          trace.push(`cancel:${name}`)
          c.update('vars', (v) => {
            v.n = Number(v.n) + 1
          })
        },
        unmount(c: import('../plugin/types').MountContext) {
          trace.push(`unmount:${name}:${c.vars.n}`)
        },
      } as CommandDefinition,
    ]),
  )
  const vm = nestedJump(commands)
  expect(vm.diagnostic).toBeUndefined()
  expect(trace).toEqual(['cancel:inner', 'cancel:outer', 'unmount:inner:2', 'unmount:outer:2'])
})
it('cancel 抛错回滚整个跳转，包括之前 cancel 的修改', () => {
  const unmounted: string[] = []
  const commands = Object.fromEntries(
    ['outer', 'inner'].map((name) => [
      `p.${name}`,
      {
        body: 'script',
        run: (c: import('../plugin/types').CommandContext) => c.enterBody(),
        cancel(c: import('../plugin/types').CommandContext) {
          c.update('vars', (v) => {
            v.n = 9
          })
          if (name === 'outer') throw Error('cancel')
        },
        unmount() {
          unmounted.push(name)
        },
      } as CommandDefinition,
    ]),
  )
  const vm = nestedJump(commands)
  expect(vm.status).toBe('halted')
  expect(vm.state.vars.n).toBe(0)
  expect(vm.state.fibers[0]?.frames[0]?.path.map((a) => a.node)).toEqual(['outer', 'inner', 'jump'])
  expect(unmounted).toEqual([])
})
it('unmount 抛错保留跳转提交结果，跳过该批剩余 UI 回调', () => {
  const trace: string[] = []
  const commands = Object.fromEntries(
    ['outer', 'inner'].map((name) => [
      `p.${name}`,
      {
        body: 'script',
        run: (c: import('../plugin/types').CommandContext) => c.enterBody(),
        cancel(c: import('../plugin/types').CommandContext) {
          c.update('vars', (v) => {
            v.n = Number(v.n) + 1
          })
        },
        unmount() {
          trace.push(name)
          if (name === 'inner') throw Error('UI')
        },
      } as CommandDefinition,
    ]),
  )
  const vm = nestedJump(commands)
  expect(vm.diagnostic).toMatchObject({
    code: 'HS6021',
    node: 'inner',
    params: { callback: 'unmount' },
  })
  expect(vm.state.vars.n).toBe(2)
  expect(vm.state.fibers[0]?.frames[0]?.label).toBe('target')
  expect(trace).toEqual(['inner'])
})
it('resolve 写入 as 局部值而不回调该块，内层普通插件激活被取消', () => {
  const trace: string[] = []
  const commands: Record<string, CommandDefinition> = {
    'p.block': {
      body: 'script',
      run: (c) => c.enterBody(),
      wake() {
        throw Error('must not wake')
      },
      cancel() {
        throw Error('must not cancel owner')
      },
      unmount() {
        trace.push('owner')
      },
    },
    'p.wrapper': {
      run: (c) => c.enterBody(),
      cancel(_c, _d, reason) {
        trace.push(reason)
      },
      unmount() {
        trace.push('inner')
      },
    },
  }
  const block = node(
    'block',
    'p.block',
    {},
    {
      result: 'result',
      body: [
        node(
          'wrapper',
          'p.wrapper',
          {},
          { body: [node('resolve', 'core.resolve', { value: lit(7) })] },
        ),
      ],
    },
  )
  const vm = Vm.start(
    options(
      program([block, set('copy', 'n', { var: 'result', scope: 'local' }), end], { n: 0 }),
      commands,
    ),
  )
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.state.vars.n).toBe(7)
  expect(trace).toEqual(['resolve', 'inner', 'owner'])
})
it('reset 从调用内清除计时队列和栈，增加 epoch 保留 seq', () => {
  let stale: import('../plugin/types').CommandContext | undefined
  const commands: Record<string, CommandDefinition> = {
    'p.block': {
      body: 'script',
      run(c) {
        stale = c
        return c.park(null, { wakeAfter: 50 })
      },
      wake: (c) => c.enterBody(),
    },
    'p.park': { run: (c) => c.park(null) },
  }
  const ir = program(
    [
      node(
        'block',
        'p.block',
        {},
        { body: [node('call', 'core.call', { target: lit('helper') })] },
      ),
      end,
    ],
    {},
    {
      helper: {
        name: 'helper',
        params: [],
        body: [
          node('reset', 'core.jump', { target: lit('target') }, { mods: [{ name: 'reset' }] }),
        ],
        src: end.src,
      },
      target: { name: 'target', params: [], body: [node('park', 'p.park'), end], src: end.src },
    },
  )
  const vm = Vm.start(options(ir, commands))
  const seq = vm.state.seq
  vm.input({ kind: 'go' })
  vm.input({ kind: 'stale' })
  vm.advance(0)
  expect(vm.diagnostic).toBeUndefined()
  expect(vm.state.epoch).toBe(1)
  expect(vm.state.timers).toEqual([])
  expect(vm.state.queue).toEqual([])
  expect(vm.state.seq).toBeGreaterThan(seq)
  expect(vm.state.fibers[0]?.frames).toHaveLength(1)
  expect(() =>
    stale?.update('vars', (v) => {
      v.bad = true
    }),
  ).toThrow('Context is no longer active')
})
it('once 项进入时记录，下次回调 items.spent 可见', () => {
  const seen: unknown[] = []
  const commands: Record<string, CommandDefinition> = {
    'p.choice': {
      items: { label: 'text' },
      run(c) {
        seen.push(c.items[0]?.spent)
        return c.enterItem('item')
      },
      wake(c) {
        seen.push(c.items[0]?.spent)
        return c.done()
      },
    },
  }
  const vm = Vm.start(
    options(
      program([
        node(
          'choice',
          'p.choice',
          {},
          {
            items: [
              { id: 'item', label: lit('one'), body: [], mods: [{ name: 'once' }], src: end.src },
            ],
          },
        ),
        end,
      ]),
      commands,
    ),
  )
  expect(vm.status).toBe('ended')
  expect(seen).toEqual([false, true])
  expect(vm.state.blocks.item?.once).toBe(true)
})
