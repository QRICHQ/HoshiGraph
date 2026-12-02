import { expect, it } from 'vitest'
import type { CommandDefinition } from '../plugin/types'
import { compiled, end, lit, node, options, program, set } from './test-support'
import { Vm } from './vm'

it('shares a transaction across assignments, compound assignments, persistent assignments and write calls', () => {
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
it('evaluates assignment subscripts before the right operand and reads a compound target once', () => {
  const ir = compiled('@state\n    x = [1, 2]\n# start\n$ x[randint(0, 0)] += len([1, 2])\n@end')
  const vm = Vm.start(options(ir))
  expect(vm.state.vars.x).toEqual([3, 2])
  expect(vm.state.rng.counter).toBe(1)
})
it.each([
  [0, 3],
  [1, 2],
  [2, 1],
])('selects the if/elif/else branch for %i', (input, expected) => {
  const ir = compiled(
    `@state\n    x = ${input}\n    result = 0\n# start\n@if x == 2\n    $ result = 1\n@elif x == 1\n    $ result = 2\n@else\n    $ result = 3\n@end`,
  )
  expect(Vm.start(options(ir)).state.vars.result).toBe(expected)
})
it.each(['structure', 'wildcard', 'condition', 'none'])(
  'supports structural equality, wildcards, conditions and no match in match for %s',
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
it('finishes for within the limit using a snapshot unaffected by mutations in the loop body', () => {
  const ir = compiled(
    '@state\n    xs = [1, 2, 3]\n    total = 0\n# start\n@for x in xs\n    $ xs = [9]\n    $ total += x\n@end',
  )
  const vm = Vm.start(options(ir, {}, { stepLimit: 20 }))
  expect(vm.status).toBe('ended')
  expect(vm.state.vars.total).toBe(6)
})
it.each([[], 1])('skips empty arrays and rejects non-arrays in for given %j', (items) => {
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
it.each(['break', 'continue'])(
  'cancels a plugin block when loop control %s crosses it',
  (control) => {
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
  },
)
it.each([false, true])(
  'preserves the caller and clears current locals on a jump with dynamic=%s',
  (dynamic) => {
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
  },
)
it.each([lit('missing'), { expr: { lit: 3 } }])('rejects the invalid jump target %j', (target) => {
  expect(Vm.start(options(program([node('jump', 'core.jump', { target })]))).diagnostic?.code).toBe(
    'HS6018',
  )
})
it('binds nested call arguments, returns implicitly and rejects incorrect arity', () => {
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
it('cancels nested blocks inside out on a jump and unmounts them inside out after commit', () => {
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
it('rolls back the entire jump including earlier cancel changes when cancel throws', () => {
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
it('preserves the committed jump and skips the remaining UI callbacks in the batch when unmount throws', () => {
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
it('writes the resolve result to the as local without calling back into the block and cancels the inner plugin activation', () => {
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
it('clears timers, the queue and the stack on reset inside a call, increments epoch and preserves seq', () => {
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
it('marks a once item on entry and exposes it through items.spent on the next callback', () => {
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
