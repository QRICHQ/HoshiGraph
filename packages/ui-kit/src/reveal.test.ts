import type { ScheduledRun } from '@hoshigraph/plugin-sdk'
import { describe, expect, it } from 'vitest'
import { reached, reveal } from './reveal'

const runs: ScheduledRun[] = [
  { text: '前一段。', at: -400, until: -280 },
  { text: '请问', at: 0, until: 60 },
  { motion: 'nod', args: [], at: 60 },
  { br: true, at: 60 },
  { text: '前辈', at: 60, until: 120, style: { ruby: 'せんぱい' } },
]
const texts = (r: ReturnType<typeof reveal>) =>
  r.visible.map((v) => (v.kind === 'br' ? '\n' : v.text)).join('')

describe('reveal', () => {
  it('shows earlier segments in full and the current one by code point', () => {
    expect(texts(reveal(runs, 0, false))).toBe('前一段。')
    expect(texts(reveal(runs, 30, false))).toBe('前一段。请')
    expect(texts(reveal(runs, 90, false))).toBe('前一段。请问\n前')
    expect(reveal(runs, 90, false).done).toBe(false)
    const end = reveal(runs, 120, false)
    expect(texts(end)).toBe('前一段。请问\n前辈')
    expect(end.done).toBe(true)
  })

  it('complete shows everything immediately', () => {
    const r = reveal(runs, 0, true)
    expect(texts(r)).toBe('前一段。请问\n前辈')
    expect(r.done).toBe(true)
  })

  it('zero-duration runs (instant text) are shown at once', () => {
    expect(texts(reveal([{ text: 'abc', at: 0, until: 0 }], 0, false))).toBe('abc')
  })

  it('reports reached action runs', () => {
    expect(reached(runs, 59, false)).toEqual([])
    expect(reached(runs, 60, false)).toEqual([2])
    expect(reached(runs, 0, true)).toEqual([2])
  })

  it('a trailing pause keeps the segment unfinished until the logic deadline', () => {
    const paused: ScheduledRun[] = [
      { text: 'A', at: 0, until: 30 },
      { text: '', at: 30, until: 1030 },
    ]
    expect(reveal(paused, 500, false)).toMatchObject({ done: false })
    expect(reveal(paused, 1030, false)).toMatchObject({ done: true })
    expect(texts(reveal(paused, 1030, false))).toBe('A')
  })
})
