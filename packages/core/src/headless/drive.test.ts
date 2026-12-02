import { expect, it, vi } from 'vitest'
import type { Answer, CommandDefinition, PromptSite } from '../index'
import {
  applyAnswer,
  drive,
  isDecision,
  parseAnswers,
  Recorder,
  replay,
  scripted,
  sequence,
  Vm,
} from '../index'
import { compiled, end, lit, node, options, program, stubs } from '../vm/test-support'

function start(command: CommandDefinition = {}, foreground = true) {
  return Vm.start(
    options(program([node('one', 'p.say'), end]), {
      'p.say': {
        foreground,
        run: (ctx) => ctx.park(null),
        wake: (ctx) => ctx.done(),
        ...command,
      },
    }),
  )
}
it('includes @end good in the ended result and records automatic default answers in the transcript', () => {
  const ir = compiled('#start\n你好\n@end good\n')
  const result = drive(Vm.start(options(ir, stubs().commands)), scripted([]))
  expect(result).toMatchObject({ outcome: 'ended', ending: 'good' })
  expect(result.transcript).toHaveLength(1)
  expect(result.transcript[0]).toMatchObject({
    tick: 0,
    label: 'start',
    op: 'vn.say',
    kind: 'say',
    show: { speaker: null, text: '你好' },
    answer: { input: { kind: 'action', name: 'advance' } },
    input: { kind: 'action', name: 'advance' },
  })
})
it('includes diagnostics and wait locations in halted/stuck/stopped/error results and keeps the VM running after prompt errors', () => {
  expect(
    drive(
      start({
        run() {
          throw new Error('bad')
        },
      }),
      scripted([]),
    ),
  ).toMatchObject({ outcome: 'halted', diagnostic: { code: 'HS6021' } })
  expect(drive(start({}, false), scripted([]))).toMatchObject({
    outcome: 'stuck',
    waiting: {
      fiber: 'f1',
      label: 'start',
      node: { id: 'one', op: 'p.say', src: { f: 0, s: 1, e: 2 } },
      wait: 'park',
    },
  })
  expect(drive(start(), () => null)).toMatchObject({
    outcome: 'stopped',
    reason: 'driver',
    site: { prompt: null },
  })
  const vm = start({
    prompt() {
      throw new Error('prompt failed')
    },
  })
  expect(drive(vm, scripted([]))).toMatchObject({
    outcome: 'error',
    diagnostic: {
      code: 'HS6021',
      params: { callback: 'prompt', message: 'prompt failed' },
      node: 'one',
      src: { f: 0, s: 1, e: 2 },
    },
  })
  expect(vm.status).toBe('running')
})
it.each([{ option: 0 }, { option: -1 }, { option: 9 }, { wait: 0 }])(
  'stops on the invalid answer %j',
  (answer) => {
    expect(drive(start(), sequence([answer]))).toMatchObject({
      outcome: 'stopped',
      reason: 'invalid-answer',
    })
  },
)
it('accepts valid option input, rejects out-of-range indices and returns stuck when wait next has no next tick', () => {
  const choice = {
    prompt: () => ({
      kind: 'choice',
      options: [{ label: 'one', input: { kind: 'choice', index: 0 } }],
    }),
  }
  const result = drive(start(choice), scripted([{ option: 0 }]))
  expect(result.outcome).toBe('ended')
  expect(result.transcript[0]).toMatchObject({
    answer: { option: 0 },
    input: { kind: 'choice', index: 0 },
  })
  expect(drive(start(choice), scripted([{ option: 1 }])).reason).toBe('invalid-answer')
  const stuck = drive(start(), scripted([{ wait: 'next' }]))
  expect(stuck).toMatchObject({
    outcome: 'stuck',
    site: { prompt: null },
    transcript: [{ answer: { wait: 'next' } }],
  })
})
it('advances to the next tick without a prompt description and supports wait next and timed waits at a prompt', () => {
  const delay = Vm.start(options(program([node('delay', 'core.wait', { duration: lit(4) }), end])))
  expect(drive(delay, scripted([]))).toMatchObject({ outcome: 'ended', tick: 4, transcript: [] })
  for (const wait of ['next', 4] as const) {
    const vm = start({ run: (ctx) => ctx.park(null, { wakeAfter: 4 }) })
    expect(drive(vm, scripted([{ wait }]))).toMatchObject({
      outcome: 'ended',
      tick: 4,
      transcript: [{ answer: { wait } }],
    })
  }
})
it('counts waits as answers and bounds recurring background timers by elapsed time from the start', () => {
  const vm = start({
    wake: (ctx, data) => ctx.park(data),
    prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
  })
  expect(drive(vm, scripted([]), { answers: 2 })).toMatchObject({
    outcome: 'limit',
    transcript: [{}, {}],
  })
  vm.advance(50)
  expect(drive(vm, sequence([{ wait: 3 }, { wait: 3 }]), { ticks: 4 })).toMatchObject({
    outcome: 'limit',
    tick: 55,
  })
  const timer = start(
    {
      run: (ctx) => ctx.park(null, { wakeAfter: 1 }),
      wake: (ctx) => ctx.park(null, { wakeAfter: 1 }),
    },
    false,
  )
  expect(drive(timer, scripted([]), { ticks: 10 })).toMatchObject({ outcome: 'limit', tick: 11 })
  const waits = start({
    run: (ctx) => ctx.park(null, { wakeAfter: 1 }),
    wake: (ctx) => ctx.park(null, { wakeAfter: 1 }),
  })
  expect(drive(waits, sequence([{ wait: 1_000_000 }]), { ticks: 10 })).toMatchObject({
    outcome: 'limit',
    tick: 11,
  })
})
it('consumes scripted answers only at decisions, consumes sequence answers every time and treats empty options as a decision', () => {
  const site: PromptSite = {
    fiber: 'f',
    instance: 'i',
    label: 'start',
    node: { id: 'n', op: 'p' },
    prompt: { kind: 'say', default: { kind: 'auto' } },
  }
  const info = { tick: 0, next: null },
    answers: Answer[] = [{ wait: 3 }]
  const s = scripted(answers),
    exact = sequence(answers)
  expect(isDecision(site)).toBe(false)
  expect(isDecision({ ...site, prompt: null })).toBe(true)
  expect(isDecision({ ...site, prompt: { kind: 'event' } })).toBe(true)
  expect(s(site, info)).toEqual({ input: { kind: 'auto' } })
  expect(exact(site, info)).toEqual({ wait: 3 })
  expect(exact(site, info)).toBeNull()
  if (!site.prompt) throw new Error('missing prompt')
  site.prompt.options = []
  expect(isDecision(site)).toBe(true)
  expect(s(site, info)).toEqual({ wait: 3 })
  expect(s(site, info)).toBeNull()
})
it.each([
  [null, '/'],
  [{}, '/'],
  [[null], '/0'],
  [[{}], '/0'],
  [[{ option: 0, input: { kind: 'x' } }], '/0'],
  [[{ extra: 1 }], '/0/extra'],
  [[{ option: -1 }], '/0/option'],
  [[{ option: 0.5 }], '/0/option'],
  [[{ emit: null }], '/0/emit'],
  [[{ emit: {} }], '/0/emit/name'],
  [[{ emit: { name: 1, args: [] } }], '/0/emit/name'],
  [[{ emit: { name: 'click' } }], '/0/emit/args'],
  [[{ emit: { name: 'click', args: {} } }], '/0/emit/args'],
  [[{ emit: { name: 'click', args: [Infinity] } }], '/0/emit/args/0'],
  [[{ emit: { name: 'click', args: [], extra: 1 } }], '/0/emit/extra'],
  [[{ wait: 0 }], '/0/wait'],
  [[{ wait: 'later' }], '/0/wait'],
  [[{ input: [] }], '/0/input'],
  [[{ input: {} }], '/0/input/kind'],
  [[{ input: { kind: 'event' } }], '/0/input/target'],
  [[{ input: { kind: 'event', target: 'i' } }], '/0/input/name'],
  [[{ input: { kind: 'event', target: 'i', name: 'x' } }], '/0/input/args'],
  [[{ input: { kind: 'x', value: Infinity } }], '/0/input/value'],
])('reports the HS6044 pointer for parseAnswers case %#', (value, path) => {
  expect(() => parseAnswers(value)).toThrow(
    expect.objectContaining({ code: 'HS6044', params: { path } }),
  )
})
it('parses every answer type with parseAnswers and returns independent JSON objects', () => {
  const answers: Answer[] = [
    { option: 0 },
    { emit: { name: 'click', args: ['key'] } },
    { input: { kind: 'event', target: 'i', name: 'x', args: [] } },
    { wait: 'next' },
    { wait: 1 },
  ]
  expect(parseAnswers(answers)).toEqual(answers)
  expect(parseAnswers(answers)).not.toBe(answers)
})

it('queues one event for an emit from the driver or answer list and records the actual input for replay', () => {
  const opts = options(
    program([
      node(
        'event',
        'p.event',
        {},
        {
          handlers: [{ id: 'clicked', event: 'click', args: [], body: [], src: end.src }],
        },
      ),
      end,
    ]),
    {
      'p.event': {
        foreground: true,
        events: { click: {} },
        run: (ctx) => ctx.park(null),
        wake: (ctx) => ctx.done(),
      },
    },
  )
  const answer: Answer = { emit: { name: 'click', args: [] } }
  for (const driver of [() => answer, scripted(parseAnswers([answer]))]) {
    const recorder = Recorder.start(opts)
    const result = drive(recorder.vm, driver)
    expect(result.outcome).toBe('ended')
    expect(result.transcript).toHaveLength(1)
    expect(result.transcript[0]).toMatchObject({
      answer,
      input: { kind: 'event', target: 'i2', name: 'click', args: [] },
    })
    const recording = recorder.recording()
    expect(recording.entries.filter((entry) => entry.op === 'input')).toHaveLength(1)
    expect(replay(recording, opts).ok).toBe(true)
  }
})
it('rejects an emit answer when production ignores it or development throws RuntimeError', () => {
  for (const dev of [true, false]) {
    for (const emit of [
      { name: 'missing', args: [] },
      { name: 'click', args: [1] },
    ]) {
      const vm = Vm.start({
        ...options(program([node('event', 'p.event'), end]), {
          'p.event': { foreground: true, events: { click: {} }, run: (ctx) => ctx.park(null) },
        }),
        dev,
      })
      expect(drive(vm, scripted([{ emit }]))).toMatchObject({
        outcome: 'stopped',
        reason: 'invalid-answer',
        transcript: [],
      })
      expect(vm.state.queue).toEqual([])
    }
  }
  const vm = start({ events: { click: {} } })
  const site = vm.prompt()
  if (!site) throw new Error('missing prompt')
  const answer: Answer = { emit: { name: 'click', args: [] } }
  expect(applyAnswer(vm, { ...site, instance: 'stale' }, answer).reason).toBe('invalid-answer')
  vi.spyOn(vm, 'emit').mockImplementation(() => {
    throw new Error('programming error')
  })
  expect(() => applyAnswer(vm, site, answer)).toThrow('programming error')
})
