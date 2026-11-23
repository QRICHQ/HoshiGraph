import { RuntimeError } from '../diagnostics'
import { isStreamName } from '../expr/random'
import { equal } from '../expr/values'
import { pointer, validator } from '../validate'
import type { Fiber, GameState } from './state'
import type { Vm } from './vm'

export interface ContentId {
  ir: string
  data?: string
  characters?: string
  logic?: string
  plugins: Record<string, string>
}
export function contentChanged(a?: ContentId | null, b?: ContentId | null): boolean | null {
  if (!a || !b) return null
  const { logic: left, ...restA } = a
  const { logic: right, ...restB } = b
  return (left !== undefined && right !== undefined && left !== right) || !equal(restA, restB)
}
export interface GameId {
  id: string
  version: string
}
export interface SaveData {
  format: 1
  runtime: string
  game: GameId | null
  content: ContentId | null
  state: GameState
}
export interface ResolutionIssue {
  fiber: string
  kind: Fiber['kind']
  frame: number
  label: string
  depth: number | null
  node: string | null
  reason: 'label' | 'params' | 'node' | 'sig' | 'container' | 'target'
  expected?: string
  actual?: string
}
export interface LoadReport {
  contentChanged: boolean | null
  migrated: { from: string; to: string } | null
  vars: { added: string[]; dropped: string[] }
  persistent: { added: string[] }
  slices: { added: string[]; unknown: string[] }
  issues: ResolutionIssue[]
  restart: { fiber: string; frame: number; label: string } | null
  discarded: string[]
}
export type LoadResult =
  | { kind: 'resumed'; vm: Vm; report: LoadReport }
  | { kind: 'changed'; report: LoadReport; restart?: () => Vm }

/** Validate external JSON before any resolver or lifecycle can observe it. */
export function validateSave(value: unknown, prefix = ''): asserts value is SaveData {
  const fail = (path: string): never => {
    throw new RuntimeError('HS6039', { path: `${prefix}${path || '/'}` })
  }
  const { record, json, string, integer, array, optional, event } = validator(fail)
  try {
    json(value, '')
  } catch {
    fail('')
  }
  const save = record(value, '')
  if (save.format !== 1) fail('/format')
  string(save.runtime, '/runtime')
  if (save.game !== null) {
    const g = record(save.game, '/game')
    string(g.id, '/game/id')
    string(g.version, '/game/version')
  }
  if (save.content !== null) {
    const c = record(save.content, '/content')
    string(c.ir, '/content/ir')
    optional(c, 'data', '/content', string)
    optional(c, 'characters', '/content', string)
    optional(c, 'logic', '/content', string)
    for (const [k, v] of Object.entries(record(c.plugins, '/content/plugins')))
      string(v, `/content/plugins/${pointer(k)}`)
  }
  const s = record(save.state, '/state')
  for (const k of ['vars', 'slices', 'plays']) record(s[k], `/state/${k}`)
  const rng = record(s.rng, '/state/rng')
  integer(rng.seed, '/state/rng/seed')
  integer(rng.counter, '/state/rng/counter')
  optional(rng, 'streams', '/state/rng', (value, path) => {
    for (const [name, count] of Object.entries(record(value, path))) {
      const entry = `${path}/${pointer(name)}`
      if (name === 'main' || !isStreamName(name)) fail(entry)
      integer(count, entry)
    }
  })
  integer(record(s.clock, '/state/clock').tick, '/state/clock/tick')
  integer(s.epoch, '/state/epoch')
  integer(s.seq, '/state/seq')
  optional(s, 'ended', '/state', (v, p) => {
    const ended = record(v, p)
    if (ended.ending !== null) string(ended.ending, `${p}/ending`)
  })
  for (const [key, v] of Object.entries(record(s.blocks, '/state/blocks'))) {
    const p = `/state/blocks/${pointer(key)}`
    const b = record(v, p)
    if (Object.hasOwn(b, 'once') && b.once !== true) fail(`${p}/once`)
    if (Object.hasOwn(b, 'when') && typeof b.when !== 'boolean') fail(`${p}/when`)
  }
  const ids = new Set<string>()
  const instances = new Set<string>()
  let main: string | undefined
  const fibers = array(s.fibers, '/state/fibers')
  fibers.forEach((value, fi) => {
    const p = `/state/fibers/${fi}`
    const f = record(value, p)
    string(f.id, `${p}/id`)
    if (ids.has(f.id as string)) fail(`${p}/id`)
    ids.add(f.id as string)
    if (!['main', 'handler', 'background'].includes(f.kind as string)) fail(`${p}/kind`)
    if (f.kind === 'main') {
      if (main !== undefined) fail(`${p}/kind`)
      main = f.id as string
    }
    integer(f.epoch, `${p}/epoch`)
    integer(f.effectsUntil, `${p}/effectsUntil`)
    if (f.kind === 'handler' || Object.hasOwn(f, 'handler')) {
      const h = record(f.handler, `${p}/handler`)
      string(h.target, `${p}/handler/target`)
      string(h.id, `${p}/handler/id`)
      event(h.event, `${p}/handler/event`)
    }
    const frames = array(f.frames, `${p}/frames`)
    if (!frames.length) fail(`${p}/frames`)
    frames.forEach((value, index) => {
      const q = `${p}/frames/${index}`
      const fr = record(value, q)
      string(fr.label, `${q}/label`)
      record(fr.locals, `${q}/locals`)
      const path = array(fr.path, `${q}/path`)
      path.forEach((value, depth) => {
        const r = `${q}/path/${depth}`
        const a = record(value, r)
        string(a.node, `${r}/node`)
        string(a.sig, `${r}/sig`)
        optional(a, 'instance', r, string)
        optional(a, 'args', r, record)
        optional(a, 'effectsUntil', r, integer)
        if (typeof a.instance === 'string') {
          if (instances.has(a.instance)) fail(`${r}/instance`)
          instances.add(a.instance)
        }
        optional(a, 'loop', r, (v, p) => {
          const loop = record(v, p)
          array(loop.items, `${p}/items`)
          integer(loop.index, `${p}/index`)
        })
        if (Object.hasOwn(a, 'wait')) {
          const w = record(a.wait, `${r}/wait`)
          if (!['park', 'child', 'call', 'delay'].includes(w.kind as string)) fail(`${r}/wait/kind`)
          if (w.kind === 'park' && !Object.hasOwn(w, 'data')) fail(`${r}/wait/data`)
          if (w.kind === 'child') {
            const slot = record(w.slot, `${r}/wait/slot`)
            const keys = Object.keys(slot)
            if (keys.length !== 1 || !['body', 'item', 'branch', 'handler'].includes(keys[0] ?? ''))
              fail(`${r}/wait/slot`)
            if (Object.hasOwn(slot, 'body')) {
              if (slot.body !== true) fail(`${r}/wait/slot/body`)
            } else string(slot[keys[0] as string], `${r}/wait/slot/${keys[0]}`)
            optional(w, 'event', `${r}/wait`, event)
          }
        }
        if (depth < path.length - 1 && record(a.wait, `${r}/wait`).kind !== 'child')
          fail(`${r}/wait/kind`)
      })
    })
  })
  const foreground = array(s.foreground, '/state/foreground')
  const locks = new Set<string>()
  foreground.forEach((id, i) => {
    string(id, `/state/foreground/${i}`)
    if (!ids.has(id as string) || locks.has(id as string)) fail(`/state/foreground/${i}`)
    locks.add(id as string)
  })
  if (main !== undefined && foreground[0] !== main) fail('/state/foreground/0')
  if (fibers.length && main === undefined) fail('/state/fibers')
  array(s.timers, '/state/timers').forEach((value, i) => {
    const p = `/state/timers/${i}`
    const t = record(value, p)
    string(t.id, `${p}/id`)
    string(t.fiber, `${p}/fiber`)
    integer(t.at, `${p}/at`)
    optional(t, 'instance', p, string)
  })
  array(s.queue, '/state/queue').forEach((value, i) => {
    const p = `/state/queue/${i}`
    const e = record(value, p)
    integer(e.tick, `${p}/tick`)
    integer(e.seq, `${p}/seq`)
    if (Object.hasOwn(e, 'input') === Object.hasOwn(e, 'event')) fail(p)
    if (Object.hasOwn(e, 'input')) {
      const input = record(e.input, `${p}/input`)
      string(input.kind, `${p}/input/kind`)
      if (input.kind === 'event') event(input, `${p}/input`)
    } else event(e.event, `${p}/event`)
  })
}
