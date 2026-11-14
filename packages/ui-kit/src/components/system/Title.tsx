/** Default `system.title`: the game title and a column of entries over the title stage. */
import type { TitleProps } from '@hoshigraph/plugin-sdk'
import type { ReactNode } from 'react'
import { useFocusOnMount } from '../../focus'

export function Title(props: TitleProps): ReactNode {
  const entries: [string, (() => void) | null][] = [
    ['开始游戏', props.start],
    ['继续', props.continue],
    ['读档', props.load],
    ['设置', props.settings],
    ['鉴赏', props.gallery],
  ]
  const first = useFocusOnMount<HTMLButtonElement>()
  return (
    <div className="hg-title" data-hg-block="">
      {props.title && <h1 className="hg-title-name">{props.title}</h1>}
      <nav className="hg-title-menu">
        {entries
          .filter((entry): entry is [string, () => void] => entry[1] !== null)
          .map(([label, action], i) => (
            <button
              key={label}
              type="button"
              className="hg-title-entry"
              // The first entry takes focus so Enter starts the game.
              ref={i === 0 ? first : undefined}
              onClick={() => action()}
            >
              {label}
            </button>
          ))}
      </nav>
    </div>
  )
}
