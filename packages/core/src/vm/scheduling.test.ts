import { isDraft } from 'immer'
import { afterEach, expect, it, vi } from 'vitest'
import type { FunctionContext } from '../plugin/types'
import * as fibers from './fibers'
import { busy } from './lock'
import * as path from './path'
import { end, lit, node, options, program } from './test-support'
import { Vm } from './vm'

afterEach(() => vi.restoreAllMocks())

it.each([50, 200])(
  'traverses the active chain once per batch index without scanning fibers or creating drafts for each of %i deferred events',
  (count) => {
    const ticks = 20
    const body = Array.from({ length: count }, (_, i) =>
      node(
        `bg${i}`,
        'p.bg',
        {},
        {
          handlers: [{ id: `h${i}`, event: 'fire', args: [], body: [], src: end.src }],
        },
      ),
    )
    body.push(node('ticker', 'p.ticker'), node('say', 'p.say'), end)
    let wakes = 0
    const opts = options(
      program(body),
      {
        'p.bg': {
          events: { fire: {} },
          run: (c) => c.detach(null, { wakeAfter: 0 }),
          wake(c, d) {
            c.emit('fire')
            return c.park(d)
          },
        },
        'p.ticker': {
          run: (c) => c.detach(null, { wakeAfter: 1 }),
          wake(c, d) {
            wakes++
            return c.park(d, { wakeAfter: 1 })
          },
        },
        'p.say': { foreground: true, run: (c) => c.park(null) },
      },
      { dev: false },
    )
    const vm = Vm.start(opts)
    vm.advance(0)
    expect(vm.state.queue).toHaveLength(count)
    const original = fibers.indexSites
    let plain = true
    const builds = vi.spyOn(fibers, 'indexSites').mockImplementation((options, state) => {
      plain &&= !isDraft(state)
      return original(options, state)
    })
    const lookup = vi.spyOn(fibers, 'instanceSite')
    const locate = vi.spyOn(path, 'locate')
    vm.advance(ticks)
    expect(vm.diagnostic).toBeUndefined()
    expect(wakes).toBe(ticks)
    expect(vm.state.queue).toHaveLength(count)
    expect(plain).toBe(true)
    // One batch for each timer, one for the deferred-only set after it, plus the initial scan.
    expect(builds.mock.calls.length).toBeGreaterThanOrEqual(ticks)
    expect(builds.mock.calls.length).toBeLessThanOrEqual(2 * ticks + 1)
    expect(lookup).not.toHaveBeenCalled()
    // Each index locates N backgrounds + ticker + main exactly once; other lookups are per step.
    expect(locate.mock.calls.length).toBeLessThanOrEqual(
      builds.mock.calls.length * (count + 2) + ticks * 10 + 10,
    )
  },
)

it('skips building a scheduling index for a computation loop with no events', () => {
  const builds = vi.spyOn(fibers, 'indexSites')
  const vm = Vm.start(
    options(
      program(
        [
          node(
            'loop',
            'core.for',
            { variable: lit('i'), iterable: lit([1, 2, 3]) },
            {
              body: [
                node('set', 'core.set', {
                  target: { expr: { var: 'n', scope: 'state' } },
                  operator: lit('+='),
                  value: { expr: { lit: 1 } },
                }),
              ],
            },
          ),
          end,
        ],
        { n: 0 },
      ),
    ),
  )
  expect(vm.status).toBe('ended')
  expect(vm.state.vars.n).toBe(3)
  expect(builds).not.toHaveBeenCalled()
})

it('treats ordinary and inert handler activations without instances as idle', () => {
  const vm = Vm.start(
    options(program([node('say', 'p.say'), end]), { 'p.say': { run: (c) => c.park(null) } }),
  )
  const state = vm.snapshot().state
  expect(busy(state, { node: 'pending', sig: 'pending' })).toBe(false)
  expect(
    busy(state, { node: 'inert', sig: 'inert', wait: { kind: 'child', slot: { handler: 'h' } } }),
  ).toBe(false)
  const act = state.fibers[0]?.frames[0]?.path[0]
  if (!act) throw Error('missing activation')
  expect(busy(state, act)).toBe(false)
  expect(busy(state, { ...act, wait: { kind: 'child', slot: { handler: 'h' } } })).toBe(true)
})

it.each([true, false])(
  'preserves read-only access, reentry protection and context lifetime when matching committed state with dev=%s',
  (dev) => {
    let vm: Vm | undefined
    let captured: FunctionContext | undefined
    let probes = 0
    const logs: string[] = []
    const opts = options(
      program(
        [node('call', 'core.call', { target: lit('sub'), args: { list: [lit('铜钥匙')] } }), end],
        { enabled: true },
        {
          sub: {
            name: 'sub',
            params: ['key'],
            src: end.src,
            body: [
              node(
                'bg',
                'p.bg',
                {},
                {
                  handlers: [
                    {
                      id: 'h',
                      event: 'use',
                      args: [{ expr: { var: 'key', scope: 'local' } }],
                      body: [],
                      src: end.src,
                      mods: [
                        {
                          name: 'if',
                          arg: {
                            call: 'eligible',
                            args: [
                              { var: 'data', scope: 'data' },
                              { var: 'key', scope: 'local' },
                            ],
                          },
                        },
                      ],
                    },
                  ],
                },
              ),
              node('say', 'p.say'),
            ],
          },
        },
      ),
      {
        'p.bg': {
          run(c) {
            c.update('block', () => ({ present: true }))
            return c.detach(null)
          },
        },
        'p.say': { foreground: true, run: (c) => c.park(null) },
      },
      {
        dev,
        data: { data: 7 },
        persistent: { vars: { p: 3 } },
        slices: { bag: { initial: ['铜钥匙'] } },
        host: { log: (entry) => logs.push(entry.kind) },
        functions: {
          eligible: {
            minArgs: 2,
            call(c, data, key) {
              if (vm) {
                probes++
                captured = c
                expect(c.vars).toBe(vm.state.vars)
                expect(c.persistent).toEqual({ p: 3 })
                expect(c.block).toEqual({ present: true })
                expect(c.slice('bag')).toEqual(['铜钥匙'])
                expect(c.now).toBe(0)
                expect([data, key]).toEqual([7, '铜钥匙'])
                expect(Object.isFrozen(c.vars)).toBe(dev)
                expect(() => c.update('vars', () => {})).toThrow(
                  expect.objectContaining({ code: 'HS6025' }),
                )
                expect(() => c.random).toThrow(expect.objectContaining({ code: 'HS6025' }))
                expect(() => vm?.input({ kind: 'go' })).toThrow(
                  expect.objectContaining({ code: 'HS6034' }),
                )
                expect(() => vm?.advance(0)).toThrow(expect.objectContaining({ code: 'HS6034' }))
              }
              return c.vars.enabled
            },
          },
        },
      },
    )
    vm = Vm.start(opts)
    const target = vm.state.fibers
      .find((f) => f.kind === 'background')
      ?.frames[0]?.path.at(-1)?.instance
    if (!target) throw Error('missing target')
    vm.input({ kind: 'event', target, name: 'use', args: ['铜钥匙'] })
    const before = vm.snapshot()
    vm.advance(0)
    expect(vm.diagnostic).toBeUndefined()
    expect(vm.snapshot()).toBe(before)
    expect(probes).toBe(1)
    if (dev) expect(() => captured?.vars).toThrow(expect.objectContaining({ code: 'HS6024' }))
    else {
      expect(captured?.vars).toBeUndefined()
      expect(logs).toEqual(['stale-context'])
    }
  },
)
