import type { JsonValue, ReadonlyValue, RunStyle, ScheduledRun } from '@hoshigraph/plugin-sdk'

export function textSpeed(value: ReadonlyValue | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export interface Segment {
  text: string
  duration: number
}
export interface ScheduledSegment {
  /** Display times in ms relative to the segment start. */
  runs: ScheduledRun[]
  duration: number
}

const STYLE_TAGS: Record<string, (style: RunStyle, arg: JsonValue | undefined) => void> = {
  b: (s) => {
    s.bold = true
  },
  i: (s) => {
    s.italic = true
  },
  u: (s) => {
    s.underline = true
  },
  s: (s) => {
    s.strike = true
  },
  color: (s, arg) => {
    if (typeof arg === 'string') s.color = arg
  },
  size: (s, arg) => {
    if (typeof arg === 'number') s.size = arg
  },
  ruby: (s, arg) => {
    if (typeof arg === 'string') s.ruby = arg
  },
}
const TIMING_TAGS = new Set(['w', 'speed', 'br'])

/**
 * The single typewriter schedule (D144, D160): durations count code points of text and
 * interpolation, `{w=x}` pauses, `{speed=x}` scales later text, `{ruby}` counts only the base,
 * `{w}` starts a new segment. With `textSpeed` 0 everything is instant and pauses are ignored.
 */
export function schedule(value: ReadonlyValue | undefined, textSpeed = 0): ScheduledSegment[] {
  const result: ScheduledSegment[] = []
  let current: ScheduledSegment = { runs: [], duration: 0 }
  let speed = 1
  const ms = Math.max(0, textSpeed)
  const open: { tag: string; arg?: JsonValue }[] = []
  if (!Array.isArray(value)) return [current]
  for (const run of value) {
    if (!run || typeof run !== 'object' || Array.isArray(run)) continue
    const at = current.duration
    if (typeof run.text === 'string') {
      const until = at + ([...run.text].length * ms) / speed
      const style = styleOf(open)
      current.runs.push({ text: run.text, at, until, ...(style ? { style } : {}) })
      current.duration = until
    } else if (typeof run.tag === 'string') {
      const arg = run.arg as JsonValue | undefined
      if (run.tag === 'w') {
        if (typeof arg === 'number') {
          if (ms > 0 && arg > 0) {
            // An empty run keeps the display "not done" for the pause, matching the logic (D160).
            current.runs.push({ text: '', at, until: at + arg })
            current.duration += arg
          }
        } else {
          result.push(current)
          current = { runs: [], duration: 0 }
        }
      } else if (run.tag === 'speed') {
        if (typeof arg === 'number' && arg > 0) speed = arg
      } else if (run.tag === 'br') current.runs.push({ br: true, at })
      else open.push({ tag: run.tag, ...(arg === undefined ? {} : { arg }) })
    } else if (typeof run.close === 'string') {
      const index = open.findLastIndex((entry) => entry.tag === run.close)
      if (index >= 0) open.splice(index, 1)
    } else if (typeof run.motion === 'string') {
      const args = Array.isArray(run.args) ? (run.args as JsonValue[]) : []
      current.runs.push({ motion: run.motion, args, at })
    } else if (run.command && typeof run.command === 'object' && !Array.isArray(run.command)) {
      const command = run.command as { op: string; args: Record<string, JsonValue> }
      current.runs.push({ command: { op: command.op, args: command.args }, at })
    }
  }
  result.push(current)
  return result
}

function styleOf(open: readonly { tag: string; arg?: JsonValue }[]): RunStyle | undefined {
  if (!open.length) return undefined
  const style: RunStyle = {}
  for (const { tag, arg } of open) {
    const apply = STYLE_TAGS[tag]
    if (apply) apply(style, arg)
    else if (!TIMING_TAGS.has(tag)) {
      style.tags ??= []
      style.tags.push({ name: tag, ...(arg === undefined ? {} : { arg }) })
    }
  }
  return style
}

/** Logic view of the schedule: plain text per segment and its duration. */
export function segments(value: ReadonlyValue | undefined, textSpeed = 0): Segment[] {
  return schedule(value, textSpeed).map((segment) => ({
    text: segment.runs.map((run) => ('text' in run ? run.text : 'br' in run ? '\n' : '')).join(''),
    duration: segment.duration,
  }))
}
