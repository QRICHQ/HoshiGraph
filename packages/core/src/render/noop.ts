import type { AudioSurface, StageSurface, UiSurface } from './types'

const noop = (): void => {}
export const noopSurfaces: { ui: UiSurface; stage: StageSurface; audio: AudioSurface } =
  Object.freeze({
    ui: Object.freeze({ mount: noop }),
    stage: Object.freeze({ motion: noop }),
    audio: Object.freeze({ play: noop, stop: noop }),
  })
