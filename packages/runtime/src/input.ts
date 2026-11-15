import type { Input, Prompt } from '@hoshigraph/core'

export type GameInput =
  | { kind: 'click'; button: number; blocked: boolean }
  | { kind: 'key'; key: string; blocked: boolean; modified?: boolean; repeat?: boolean }
  | { kind: 'wheel'; deltaY: number; blocked: boolean }
  /** Right click. */
  | { kind: 'context'; blocked: boolean }
export type InputDecision =
  | { kind: 'input'; input: Input }
  | { kind: 'rollback' | 'rollforward' | 'close' | 'menu' | 'stopSkip' }
  | null

/** DOM-independent decisions; a wait with no prompt never synthesizes an advance. */
export function mapInput(
  event: GameInput,
  state: {
    prompt: Prompt | null
    system: boolean
    back: number
    forward: number
    skipping?: boolean
  },
): InputDecision {
  // Escape and right click go one level back, or open the system menu during play.
  if (event.kind === 'context' || (event.kind === 'key' && event.key === 'Escape'))
    return { kind: state.system ? 'close' : 'menu' }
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
  // While skipping, an advance gesture only stops the skip, even during a wait (D182).
  if (advance && state.skipping) return { kind: 'stopSkip' }
  return advance && state.prompt?.default ? { kind: 'input', input: state.prompt.default } : null
}
