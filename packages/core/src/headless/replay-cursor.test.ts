import { expect, it } from 'vitest'
import { Recorder, startReplay } from '../index'
import { end, node, options, program } from '../vm/test-support'

it('keeps the advance pending across bounded steps and verifies its hash only at the end', () => {
  const content = options(program([node('wait', 'p.wait'), end]), {
    'p.wait': { run: (ctx) => ctx.park(null) },
  })
  const recorder = Recorder.start(content)
  recorder.vm.advance(25)
  const recording = recorder.recording()
  const advance = recording.entries[0]
  if (advance?.op !== 'advance') throw new Error('Expected a recorded advance')
  advance.hash = 'wrong'
  const cursor = startReplay(recording, content)
  expect(cursor.step()).toBe(true)
  for (const tick of [5, 10]) {
    expect(cursor.step(tick)).toBe(true)
    expect(cursor.vm?.state.clock.tick).toBe(tick)
    expect(cursor.nextTick).toBe(tick)
    expect(cursor.result().applied).toBe(0)
    expect(cursor.result().divergence).toBeUndefined()
  }
  expect(cursor.step(100)).toBe(true)
  expect(cursor.result().divergence).toMatchObject({ entry: 0, tick: 25, reason: 'hash' })
  expect(cursor.nextTick).toBeNull()
})
