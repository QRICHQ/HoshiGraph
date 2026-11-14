/** Typewriter reveal over scheduled runs (D160): what is visible `elapsed` ms into a segment. */
import type { ScheduledRun } from '@hoshigraph/plugin-sdk'

export type VisibleRun =
  | {
      kind: 'text'
      index: number
      text: string
      full: boolean
      run: Extract<ScheduledRun, { text: string }>
    }
  | { kind: 'br'; index: number }

export interface Reveal {
  visible: VisibleRun[]
  /** Every run of the current segment is fully shown. */
  done: boolean
}

export function reveal(runs: readonly ScheduledRun[], elapsed: number, complete: boolean): Reveal {
  const visible: VisibleRun[] = []
  let done = true
  runs.forEach((run, index) => {
    if ('br' in run) {
      if (complete || run.at <= elapsed) visible.push({ kind: 'br', index })
      else done = false
      return
    }
    if (!('text' in run)) {
      if (!complete && run.at > elapsed) done = false
      return
    }
    const chars = [...run.text]
    let shown = chars.length
    if (!complete && run.until > elapsed) {
      done = false
      const span = run.until - run.at
      shown = span > 0 ? Math.floor((chars.length * Math.max(0, elapsed - run.at)) / span) : 0
    }
    if (shown > 0)
      visible.push({
        kind: 'text',
        index,
        text: chars.slice(0, shown).join(''),
        full: shown === chars.length,
        run,
      })
  })
  return { visible, done }
}

/** Indices of motion / command runs reached by `elapsed` (all of them once complete). */
export function reached(
  runs: readonly ScheduledRun[],
  elapsed: number,
  complete: boolean,
): number[] {
  const result: number[] = []
  runs.forEach((run, index) => {
    if (('motion' in run || 'command' in run) && (complete || run.at <= elapsed)) result.push(index)
  })
  return result
}
