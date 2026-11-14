/** Default `system.saveload`: a grid of save slots. Driven by the shell, not by the VM. */
import type { SaveLoadProps } from '@hoshigraph/plugin-sdk'
import type { ReactNode } from 'react'
import { ScreenHeader } from './ScreenHeader'

export function SaveLoad(props: SaveLoadProps): ReactNode {
  return (
    <div className="hg-screen hg-saveload" data-hg-block="" data-mode={props.mode}>
      <ScreenHeader title={props.mode === 'save' ? '存档' : '读档'} close={props.close} />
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
