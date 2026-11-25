/** Default `system.gallery`: CG, endings and the music room, from shell-side unlocks (D171). */
import type { GalleryProps } from '@hoshigraph/plugin-sdk'
import { type ReactNode, useState } from 'react'
import { ScreenHeader } from './ScreenHeader'

type Tab = 'cg' | 'endings' | 'music'
const TABS: [Tab, string][] = [
  ['cg', 'CG'],
  ['endings', '结局'],
  ['music', '音乐'],
]

export function Gallery(props: GalleryProps): ReactNode {
  const tabs = TABS.filter(([tab]) => props[tab].length > 0)
  const [tab, setTab] = useState<Tab>(tabs[0]?.[0] ?? 'cg')
  const [viewing, setViewing] = useState<string | null>(null)
  return (
    <div className="hg-screen hg-gallery" data-hg-block="">
      <ScreenHeader title="鉴赏" close={props.close} />
      {tabs.length > 1 && (
        <div className="hg-tabs" role="tablist">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === tab}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {tab === 'cg' && (
        <ul className="hg-cg-grid">
          {props.cg.map((cg) => (
            <li key={cg.name}>
              <button
                type="button"
                className="hg-cg"
                disabled={!cg.unlocked}
                aria-label={cg.unlocked ? cg.name : '未解锁'}
                onClick={() => setViewing(cg.url)}
              >
                {cg.unlocked && cg.url ? <img src={cg.url} alt="" /> : <span>？</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {tab === 'endings' && (
        <ol className="hg-gallery-list">
          {props.endings.map((ending) => (
            <li key={ending.name} data-unlocked={ending.unlocked || undefined}>
              {ending.unlocked ? ending.title : '？？？'}
            </li>
          ))}
        </ol>
      )}
      {tab === 'music' && (
        <ol className="hg-gallery-list">
          {props.music.map((track) => {
            const playing = props.playing === track.asset
            return (
              <li key={track.asset} data-unlocked={track.unlocked || undefined}>
                <button
                  type="button"
                  className="hg-track"
                  disabled={!track.unlocked}
                  aria-pressed={playing}
                  onClick={() => props.play(playing ? null : track.asset)}
                >
                  <span className="hg-track-icon" aria-hidden="true">
                    {playing ? '■' : '▶'}
                  </span>
                  {track.unlocked ? track.title : '？？？'}
                </button>
              </li>
            )
          })}
        </ol>
      )}
      {viewing && (
        <button type="button" className="hg-cg-viewer" onClick={() => setViewing(null)}>
          <img src={viewing} alt="" />
        </button>
      )}
    </div>
  )
}
