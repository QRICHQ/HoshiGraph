/** Default `system.confirm`: a modal question over whatever screen asked it. */
import type { ConfirmProps } from '@hoshigraph/plugin-sdk'
import type { ReactNode } from 'react'
import { useFocusOnMount } from '../../focus'

export function Confirm(props: ConfirmProps): ReactNode {
  const confirm = useFocusOnMount<HTMLButtonElement>()
  return (
    <div className="hg-confirm-backdrop" data-hg-block="">
      <div className="hg-confirm" role="alertdialog" aria-modal="true" aria-label={props.message}>
        <p>{props.message}</p>
        <div className="hg-confirm-actions">
          <button type="button" className="hg-button" onClick={() => props.cancel()}>
            取消
          </button>
          <button
            type="button"
            className="hg-button hg-button-primary"
            ref={confirm}
            onClick={() => props.confirm()}
          >
            确定
          </button>
        </div>
      </div>
    </div>
  )
}
