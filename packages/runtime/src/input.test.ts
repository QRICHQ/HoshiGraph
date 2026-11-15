import { describe, expect, it } from 'vitest'
import { type GameInput, mapInput } from './input'

const input = { kind: 'action', name: 'advance' }
const state = { prompt: { kind: 'say', default: input }, system: false, back: 1, forward: 0 }
describe('input decisions', () => {
  it.each<GameInput>([
    { kind: 'click', button: 0, blocked: false },
    { kind: 'key', key: ' ', blocked: false },
    { kind: 'key', key: 'Enter', blocked: false },
  ])('advances only the prompt default: %o', (event) => {
    expect(mapInput(event, state)).toEqual({ kind: 'input', input })
    expect(mapInput(event, { ...state, prompt: null })).toBeNull()
    expect(mapInput(event, { ...state, prompt: { kind: 'choice' } })).toBeNull()
    expect(mapInput({ ...event, blocked: true }, state)).toBeNull()
    expect(mapInput(event, { ...state, system: true })).toBeNull()
    // Skipping: the gesture stops the skip, also during a wait without a prompt.
    expect(mapInput(event, { ...state, skipping: true })).toEqual({ kind: 'stopSkip' })
    expect(mapInput(event, { ...state, prompt: null, skipping: true })).toEqual({
      kind: 'stopSkip',
    })
    expect(mapInput({ ...event, blocked: true }, { ...state, skipping: true })).toBeNull()
  })
  it.each<GameInput>([
    { kind: 'wheel', deltaY: -1, blocked: false },
    { kind: 'key', key: 'PageUp', blocked: false },
  ])('rolls back when available: %o', (event) => {
    expect(mapInput(event, state)).toEqual({ kind: 'rollback' })
    expect(mapInput(event, { ...state, back: 0 })).toBeNull()
  })
  it.each<GameInput>([
    { kind: 'wheel', deltaY: 1, blocked: false },
    { kind: 'key', key: 'PageDown', blocked: false },
  ])('prefers rollforward and otherwise advances: %o', (event) => {
    expect(mapInput(event, { ...state, forward: 1 })).toEqual({ kind: 'rollforward' })
    expect(mapInput(event, state)).toEqual({ kind: 'input', input })
    expect(mapInput(event, { ...state, prompt: null })).toBeNull()
  })
  it('closes system screens with Escape even from a blocked target', () => {
    expect(
      mapInput({ kind: 'key', key: 'Escape', blocked: true }, { ...state, system: true }),
    ).toEqual({ kind: 'close' })
  })
  it.each<GameInput>([
    { kind: 'click', button: 1, blocked: false },
    { kind: 'wheel', deltaY: 0, blocked: false },
    { kind: 'key', key: 'Enter', blocked: false, modified: true },
    { kind: 'key', key: ' ', blocked: false, repeat: true },
  ])('ignores non-game input: %o', (event) => expect(mapInput(event, state)).toBeNull())
})
it('maps Escape and right click to back or the system menu', () => {
  const state = { prompt: null, system: false, back: 0, forward: 0 }
  const events: GameInput[] = [
    { kind: 'context', blocked: true },
    { kind: 'key', key: 'Escape', blocked: true },
  ]
  for (const event of events) {
    expect(mapInput(event, state)).toEqual({ kind: 'menu' })
    expect(mapInput(event, { ...state, system: true })).toEqual({ kind: 'close' })
  }
})
