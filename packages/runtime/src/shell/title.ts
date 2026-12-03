/** Title backdrop when the game has no `# _title` label: config background and music. */
import type { AudioScene, RenderFrame, StageNode } from '@hoshigraph/core'

export function staticTitleFrame(
  config: { background?: string; music?: string },
  mode: RenderFrame['mode'],
): RenderFrame {
  const nodes: StageNode[] = config.background
    ? [
        {
          key: 'title/bg',
          src: config.background,
          x: 960,
          y: 540,
          anchor: { x: 0.5, y: 0.5 },
          fit: 'cover',
          hint: { label: config.background },
        },
      ]
    : []
  return {
    now: 0,
    mode,
    revision: 0,
    stage: { nodes, screen: {}, intents: [] },
    audio: {
      channels: config.music ? { music: { asset: config.music, loop: true } } : {},
      intents: [],
    },
    ui: [],
  }
}

/** The music room replaces the title's music channel while a track is playing. */
export function withMusic(frame: RenderFrame, music: string | null | undefined): RenderFrame {
  if (!music) return frame
  const channels: AudioScene = { ...frame.audio.channels, music: { asset: music, loop: true } }
  return { ...frame, audio: { ...frame.audio, channels } }
}
