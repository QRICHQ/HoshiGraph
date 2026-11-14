/** Default `hud.quickmenu`: save, load and rollback buttons. */
import type { ReactNode } from 'react'
import { useHost } from '../host'

export function QuickMenu(): ReactNode {
  const { actions } = useHost()
  return (
    <nav className="hg-quickmenu" data-hg-block="">
      <button type="button" disabled={!actions.canRollback()} onClick={() => actions.rollback()}>
        回退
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
