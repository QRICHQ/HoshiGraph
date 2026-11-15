/** Default `hud.quickmenu`: rollback, backlog, skip, auto, save and load (D181, D182). */
import type { ReactNode } from 'react'
import { useHost } from '../host'

export function QuickMenu(): ReactNode {
  const { actions } = useHost()
  const mode = actions.playMode()
  return (
    <nav className="hg-quickmenu" data-hg-block="">
      <button type="button" disabled={!actions.canRollback()} onClick={() => actions.rollback()}>
        回退
      </button>
      <button type="button" onClick={() => actions.backlog()}>
        历史
      </button>
      <button type="button" aria-pressed={mode === 'skip'} onClick={() => actions.toggle('skip')}>
        快进
      </button>
      <button type="button" aria-pressed={mode === 'auto'} onClick={() => actions.toggle('auto')}>
        自动
      </button>
      <button type="button" onClick={() => actions.save()}>
        存档
      </button>
      <button type="button" onClick={() => actions.load()}>
        读档
      </button>
    </nav>
  )
}
