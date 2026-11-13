import type { ReadonlyValue } from '@hoshigraph/plugin-sdk'

export function textSpeed(value: ReadonlyValue | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export interface Segment {
  text: string
  duration: number
}

/** Evaluated text runs already contain interpolation text and millisecond pauses. */
export function segments(value: ReadonlyValue | undefined, textSpeed = 0): Segment[] {
  const result: Segment[] = []
  let current: Segment = { text: '', duration: 0 }
  let speed = 1
  const ms = Math.max(0, textSpeed)
  if (!Array.isArray(value)) return [current]
  for (const run of value) {
    if (!run || typeof run !== 'object' || Array.isArray(run)) continue
    if (typeof run.text === 'string') {
      current.text += run.text
      current.duration += ([...run.text].length * ms) / speed
    } else if (run.tag === 'br') current.text += '\n'
    else if (run.tag === 'w') {
      if (typeof run.arg === 'number') {
        if (ms > 0) current.duration += Math.max(0, run.arg)
      } else {
        result.push(current)
        current = { text: '', duration: 0 }
      }
    } else if (run.tag === 'speed' && typeof run.arg === 'number' && run.arg > 0) speed = run.arg
  }
  result.push(current)
  return result
}

export function plainText(value: ReadonlyValue | undefined): string {
  return segments(value)
    .map((segment) => segment.text)
    .join('')
}
