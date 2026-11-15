/** Default `system.menu`: the in-game system menu (Escape or right click). */
import type { MenuProps } from '@hoshigraph/plugin-sdk'
import type { ReactNode } from 'react'
import { useFocusOnMount } from '../../focus'

export function SystemMenu(props: MenuProps): ReactNode {
  const entries: [string, () => void][] = [
    ['存档', props.save],
    ['读档', props.load],
    ['设置', props.settings],
    ['历史记录', props.backlog],
    ['返回标题', props.title],
    ['返回游戏', props.close],
  ]
  const first = useFocusOnMount<HTMLButtonElement>()
  return (
    <div className="hg-screen hg-menu" data-hg-block="">
      <nav className="hg-menu-list">
        {entries.map(([label, action], i) => (
          <button
            key={label}
            type="button"
            className="hg-menu-entry"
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
