/** Default `system.ending` (D197): the ending's title over the game's last frame. */
import type { EndingProps } from '@hoshigraph/plugin-sdk'
import type { ReactNode } from 'react'
import { useFocusOnMount } from '../../focus'

export function Ending(props: EndingProps): ReactNode {
  const leave = useFocusOnMount<HTMLButtonElement>()
  const unlocked = props.endings.filter((ending) => ending.unlocked).length
  return (
    <div
      className="hg-ending"
      data-hg-block=""
      role="dialog"
      aria-modal="true"
      aria-label={props.ending?.title ?? 'END'}
    >
      <div className="hg-ending-body">
        <p className="hg-ending-mark">END</p>
        {props.ending && <h1 className="hg-ending-title">{props.ending.title}</h1>}
        {props.endings.length > 1 && (
          <div className="hg-ending-progress">
            <ol aria-hidden="true">
              {props.endings.map((ending) => (
                <li
                  key={ending.name}
                  data-unlocked={ending.unlocked || undefined}
                  data-current={ending.name === props.ending?.name || undefined}
                />
              ))}
            </ol>
            <span>
              已达成结局 {unlocked} / {props.endings.length}
            </span>
          </div>
        )}
        <button
          type="button"
          className="hg-button hg-button-primary"
          ref={leave}
          onClick={() => props.leave()}
        >
          {props.next === 'title' ? '返回标题' : '从头开始'}
        </button>
      </div>
    </div>
  )
}
