import { expect, it } from 'vitest'
import { executionWhere, sourceLocation } from './debug'
import { node, options, program } from './test-support'
import { Vm } from './vm'

it('describes the lock stack, call frames and nested activations with IR operations and UTF-16 positions', () => {
  const prefix = '😀 '
  const ir = program(
    [node('call', 'core.call', { target: { lit: 'sub' } })],
    {},
    {
      sub: {
        name: 'sub',
        params: [],
        src: { f: 0, s: 10, e: 15 },
        body: [
          node(
            'outer',
            'p.outer',
            {},
            {
              src: { f: 0, s: 20, e: 25 },
              body: [node('wait', 'p.wait', {}, { src: { f: 0, s: 30 + prefix.length, e: 40 } })],
            },
          ),
        ],
      },
    },
  )
  const vm = Vm.start(
    options(ir, {
      'p.outer': { run: (ctx) => ctx.enterBody() },
      'p.wait': { foreground: true, run: (ctx) => ctx.park({ waiting: true }) },
    }),
  )
  const where = executionWhere(ir, vm.save(), { 'test.hoshi': [0, 10, 20, 30] })
  expect(where).toMatchObject({
    foreground: ['f1'],
    fibers: [
      {
        id: 'f1',
        kind: 'main',
        epoch: 0,
        frames: [
          {
            label: 'start',
            source: { file: 'test.hoshi', line: 1, col: 1, offset: 0 },
            path: [{ op: 'core.call', wait: { kind: 'call' } }],
          },
          {
            label: 'sub',
            source: { file: 'test.hoshi', line: 2, col: 1, offset: 10 },
            path: [
              {
                node: 'outer',
                sig: 'outer',
                op: 'p.outer',
                source: { file: 'test.hoshi', line: 3, col: 1, offset: 20 },
                wait: { kind: 'child' },
              },
              {
                node: 'wait',
                sig: 'wait',
                op: 'p.wait',
                source: { file: 'test.hoshi', line: 4, col: 4, offset: 33 },
                wait: { kind: 'park', data: { waiting: true } },
              },
            ],
          },
        ],
      },
    ],
  })
  expect(JSON.parse(JSON.stringify(where))).toEqual(where)
  vm.dispose()
})

it('uses one-based positions with missing or empty source tables', () => {
  const ir = program([])
  for (const lines of [undefined, { 'test.hoshi': [] }])
    expect(sourceLocation(ir, { f: 0, s: 3 }, lines)).toEqual({
      file: 'test.hoshi',
      line: 1,
      col: 4,
      offset: 3,
    })
})
