import { type RefObject, useEffect, useRef } from 'react'

/**
 * Moves focus into a system screen when it opens, so Enter and arrow keys work without a mouse.
 * Screens are modal: the game underneath is paused and must not keep keyboard focus.
 */
export function useFocusOnMount<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])
  return ref
}
