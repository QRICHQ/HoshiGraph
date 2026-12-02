import { definePlugin, type TextboxProps } from '@hoshigraph/plugin-sdk'
import { RichText, reveal, useInlineRuns, useNow } from '@hoshigraph/ui-kit'
import type { CSSProperties } from 'react'

// Replaces the dialogue box. Saves, rollback and the backlog keep working because they never
// depend on this component; it only draws the props it is given.
function Textbox(props: TextboxProps) {
  const elapsed = useNow() - props.since
  const { visible, done } = reveal(props.runs, elapsed, props.complete)
  useInlineRuns(props, elapsed) // keeps ~motion and inline commands firing
  return (
    <div
      className="hg-textbox __ID__"
      // Theme hooks shared with the default textbox: speaker colour, speaker and read state.
      style={props.color ? ({ '--hg-speaker-color': props.color } as CSSProperties) : undefined}
      data-speaker={props.speaker === null ? undefined : (props.character ?? 'oneshot')}
      data-read={props.read || undefined}
    >
      {props.speaker !== null && <div className="hg-nameplate">{props.speaker}</div>}
      <div className="hg-text">
        <RichText runs={visible} />
        {done && <span className="hg-next" aria-hidden="true" />}
      </div>
    </div>
  )
}

export default definePlugin({
  id: '__ID__',
  setup(api) {
    api.ui.slot('dialog.textbox', Textbox)
  },
})
