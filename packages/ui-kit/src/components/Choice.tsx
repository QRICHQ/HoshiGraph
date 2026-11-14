/** Default `dialog.choice`: option buttons and an optional countdown bar. */
import type { ChoiceProps } from '@hoshigraph/plugin-sdk'
import type { CSSProperties, ReactNode } from 'react'
import { useNow } from '../host'
import { reveal } from '../reveal'
import { RichText } from './RichText'

export function Choice(props: ChoiceProps): ReactNode {
  return (
    <div className="hg-choice" data-style={props.style ?? undefined}>
      {props.timeout && <Countdown {...props.timeout} />}
      {props.options.map((option, i) => (
        <button
          // Options have no stable id in props; their order is stable within one prompt.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          key={i}
          type="button"
          className="hg-choice-option"
          data-chosen={option.chosen || undefined}
          onClick={(event) => {
            event.stopPropagation()
            option.select()
          }}
        >
          <RichText runs={reveal(option.runs, 0, true).visible} />
        </button>
      ))}
    </div>
  )
}

function Countdown({ since, deadline }: { since: number; deadline: number }): ReactNode {
  const now = useNow()
  const left = deadline > since ? Math.max(0, (deadline - now) / (deadline - since)) : 0
  return (
    <div className="hg-countdown" role="progressbar" aria-valuenow={Math.round(left * 100)}>
      <div className="hg-countdown-bar" style={{ '--hg-left': left } as CSSProperties} />
    </div>
  )
}
