/** Gallery unlocks observed from main-game frames (D171); the title VM never reaches here. */
import type { RenderFrame, Vm } from '@hoshigraph/core'

export type UnlockKind = 'cg' | 'endings' | 'music'
export interface GalleryIndex {
  cg: ReadonlySet<string>
  endings: ReadonlySet<string>
  music: ReadonlySet<string>
}

export function observeUnlocks(
  frame: RenderFrame,
  vm: Vm,
  index: GalleryIndex,
  unlock: (kind: UnlockKind, id: string) => void,
): void {
  for (const node of frame.stage.nodes)
    for (const src of typeof node.src === 'string' ? [node.src] : node.src)
      if (index.cg.has(src)) unlock('cg', src)
  for (const channel of Object.values(frame.audio.channels))
    if (channel && index.music.has(channel.asset)) unlock('music', channel.asset)
  const ending = vm.status === 'ended' ? vm.state.ended?.ending : null
  if (ending && index.endings.has(ending)) unlock('endings', ending)
}
