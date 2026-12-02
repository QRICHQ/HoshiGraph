/** Headless capture page (D206): the page side of `hoshi screenshot` and `hoshi layout`. */
import type { HoshiCapture } from '@hoshigraph/core'
import { startGame } from './game'
import { createMemoryStorage } from './storage'
import type { GameBundle } from './types'

declare global {
  interface Window {
    __hoshiCapture?: HoshiCapture
  }
}

/**
 * Starts the game in capture mode and installs `window.__hoshiCapture` once it can take requests.
 * Requests run one at a time; each replaces the VM and draws its final frame before settling.
 */
export async function startCapture(options: {
  element: HTMLElement
  game: GameBundle
}): Promise<void> {
  const handle = await startGame({
    element: options.element,
    game: options.game,
    storage: createMemoryStorage(),
    capture: true,
  })
  const control = handle.capture()
  window.__hoshiCapture = {
    async show({ save, insets, persistent, read }) {
      control.setInsets(insets)
      control.show(save, { persistent, read })
      return control.settle()
    },
    async replay({ recording, tick, insets }) {
      control.setInsets(insets)
      await control.replay(recording, tick)
      return control.settle()
    },
  }
}
