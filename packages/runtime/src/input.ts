import type { Input, Prompt } from '@hoshigraph/core'

export type GameInput =
  | { kind: 'click'; button: number; blocked: boolean }
  | { kind: 'key'; key: string; blocked: boolean; modified?: boolean; repeat?: boolean }
  | { kind: 'wheel'; deltaY: number; blocked: boolean }
export type InputDecision =
  | { kind: 'input'; input: Input }
  | { kind: 'rollback' | 'rollforward' | 'close' }
  | null

/** DOM-independent decisions; a wait with no prompt never synthesizes an advance. */
export function mapInput(
  event: GameInput,
  state: { prompt: Prompt | null; system: boolean; back: number; forward: number },
): InputDecision {
  if (event.kind === 'key' && event.key === 'Escape' && state.system) return { kind: 'close' }
  if (state.system || event.blocked || (event.kind === 'key' && (event.modified || event.repeat)))
    return null
  if (
    (event.kind === 'key' && event.key === 'PageUp') ||
    (event.kind === 'wheel' && event.deltaY < 0)
  )
    return state.back > 0 ? { kind: 'rollback' } : null
  const forward =
    (event.kind === 'key' && event.key === 'PageDown') ||
    (event.kind === 'wheel' && event.deltaY > 0)
  if (forward && state.forward > 0) return { kind: 'rollforward' }
  const advance =
    forward ||
    (event.kind === 'click' && event.button === 0) ||
    (event.kind === 'key' && [' ', 'Enter'].includes(event.key))
  return advance && state.prompt?.default ? { kind: 'input', input: state.prompt.default } : null
}
