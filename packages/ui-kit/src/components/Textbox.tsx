/** Default `dialog.textbox`: nameplate, typewriter text, inline motions and commands. */
import type { TextboxProps } from '@hoshigraph/plugin-sdk'
import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react'
import { useHost, useNow } from '../host'
import { reached, reveal } from '../reveal'
import { RichText } from './RichText'

export function Textbox(props: TextboxProps): ReactNode {
  const now = useNow()
  const elapsed = now - props.since
  const { visible, done } = reveal(props.runs, elapsed, props.complete)
  useInlineRuns(props, elapsed)
  const style = props.color ? ({ '--hg-speaker-color': props.color } as CSSProperties) : undefined
  return (
    <div
      className="hg-textbox"
      data-speaker={props.speaker === null ? undefined : (props.character ?? 'oneshot')}
      data-read={props.read || undefined}
      style={style}
    >
      {props.speaker !== null && <div className="hg-nameplate">{props.speaker}</div>}
      <div className="hg-text">
        <RichText runs={visible} />
        {done && <span className="hg-next" aria-hidden="true" />}
      </div>
    </div>
  )
}

/**
 * Fires inline motions and commands as the reveal reaches them (D163). When a segment first
 * appears in a restore frame (load, rollback), runs it has already reached are not replayed;
 * earlier segments (`at < 0`) never are. Replacement textboxes call it to keep `~motion` and
 * inline commands working.
 */
export function useInlineRuns(props: TextboxProps, elapsed: number): void {
  const host = useHost()
  const fired = useRef<{ since: number; done: Set<number> } | null>(null)
  if (fired.current?.since !== props.since) {
    const restoring = host.mode() === 'restore'
    const done = new Set(restoring ? reached(props.runs, elapsed, props.complete) : [])
    props.runs.forEach((run, i) => {
      if (('motion' in run || 'command' in run) && run.at < 0) done.add(i)
    })
    fired.current = { since: props.since, done }
  }
  const hits = reached(props.runs, elapsed, props.complete)
  useEffect(() => {
    const done = fired.current?.done
    if (!done) return
    for (const index of hits) {
      if (done.has(index)) continue
      done.add(index)
      const run = props.runs[index]
      if (run && 'motion' in run) props.onMotion(run.motion, run.args)
      else if (run && 'command' in run) host.inline(run.command)
    }
  })
}
