/** Default `system.saveload`: a grid of save slots. Driven by the shell, not by the VM. */
import type { ReactNode } from 'react'

export interface SaveSlotInfo {
  index: number
  /** `null` for an empty slot. */
  summary: { text: string; time: string; thumbnail?: string } | null
}
export interface SaveLoadProps {
  mode: 'save' | 'load'
  slots: SaveSlotInfo[]
  pick(index: number): void
  close(): void
}

export function SaveLoad(props: SaveLoadProps): ReactNode {
  return (
    <div className="hg-screen hg-saveload" data-hg-block="" data-mode={props.mode}>
      <header>
        <h2>{props.mode === 'save' ? '存档' : '读档'}</h2>
        <button type="button" className="hg-close" onClick={() => props.close()}>
          返回
        </button>
      </header>
      <ol className="hg-slots">
        {props.slots.map((slot) => (
          <li key={slot.index}>
            <button
              type="button"
              className="hg-slot"
              disabled={props.mode === 'load' && !slot.summary}
              onClick={() => props.pick(slot.index)}
            >
              <span className="hg-slot-number">{String(slot.index + 1).padStart(2, '0')}</span>
              {slot.summary ? (
                <>
                  {slot.summary.thumbnail && <img src={slot.summary.thumbnail} alt="" />}
                  <span className="hg-slot-text">{slot.summary.text}</span>
                  <time>{slot.summary.time}</time>
                </>
              ) : (
                <span className="hg-slot-empty">空</span>
              )}
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
