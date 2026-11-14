import type { Motion, StageIntent, StageNode } from '@hoshigraph/core'
import { describe, expect, it } from 'vitest'
import { dissolveWeights, Reconciler } from './present'

const bg = (src: string): StageNode => ({ key: 'stage/bg', src, x: 960, y: 540, fit: 'cover' })
const hina = (x = 960, src: string | string[] = ['h/base', 'h/face/smile']): StageNode => ({
  key: 'stage/char:hina',
  src,
  x,
  y: 1080,
})
const transition = (key: string, name: string, duration: number, at = 0): StageIntent => ({
  kind: 'transition',
  key,
  transition: { name, duration },
  at,
})
const live = (nodes: StageNode[], intents: StageIntent[] = []) => ({
  mode: 'live' as const,
  nodes,
  intents,
})
const alphaOf = (r: Reconciler, now: number, id: string) =>
  r.sample(now).sprites.find((s) => s.id === id)?.alpha

describe('reconciler', () => {
  it('applies changes without intents immediately', () => {
    const r = new Reconciler()
    r.apply(live([bg('a')]), 0)
    r.apply(live([bg('b'), hina()]), 10)
    const picture = r.sample(10)
    expect(picture.sprites.map((s) => [s.id, s.alpha])).toEqual([
      ['stage/bg', 1],
      ['stage/char:hina', 1],
    ])
    expect(picture.idle).toBe(true)
  })

  it('fades a new node in and keeps a removed node until its exit finishes', () => {
    const r = new Reconciler()
    r.apply(live([hina()], [transition('stage/char:hina', 'dissolve', 500, 100)]), 100)
    expect(alphaOf(r, 100, 'stage/char:hina')).toBe(0)
    expect(alphaOf(r, 350, 'stage/char:hina')).toBeCloseTo(0.5)
    expect(r.sample(600).idle).toBe(true)
    r.apply(live([], [transition('stage/char:hina', 'dissolve', 200, 1000)]), 1000)
    expect(alphaOf(r, 1100, 'stage/char:hina')).toBeCloseTo(0.5)
    expect(r.sample(1200).sprites).toEqual([])
  })

  it('cross-fades a source change; fade passes through empty', () => {
    const r = new Reconciler()
    r.apply(live([hina()]), 0)
    r.apply(
      live(
        [hina(960, ['h/base', 'h/face/sad'])],
        [transition('stage/char:hina', 'dissolve', 400, 0)],
      ),
      0,
    )
    const mid = r.sample(200).sprites
    // The old picture stays opaque under the incoming one, so the midpoint does not dip (D174).
    expect(mid.map((s) => [s.id, s.alpha])).toEqual([
      ['stage/char:hina#from', 1],
      ['stage/char:hina', 0.5],
    ])
    const late = r.sample(340).sprites.map((s) => s.alpha)
    expect(late[0]).toBeCloseTo(0.5)
    expect(late[1]).toBeCloseTo(0.85)
    r.apply(live([hina(960, 'h/x')], [transition('stage/char:hina', 'fade', 400, 1000)]), 1000)
    expect(r.sample(1200).sprites.map((s) => s.alpha)).toEqual([0, 0])
  })

  it('whole-stage transitions request a snapshot and skip per-node ramps', () => {
    const r = new Reconciler()
    r.apply(live([bg('a'), hina()]), 0)
    const result = r.apply(
      live(
        [bg('b')],
        [transition('stage/*', 'fade', 1000, 50), transition('stage/bg', 'fade', 1000, 50)],
      ),
      50,
    )
    expect(result.snapshot).toBe(true)
    expect(r.sample(300).scene).toEqual({ snapshot: 0.5, live: 0 })
    expect(r.sample(800).scene).toEqual({ snapshot: 0, live: expect.closeTo(0.5) })
    // The removed character is gone at once; the snapshot carries the old picture.
    expect(r.sample(800).sprites.map((s) => s.id)).toEqual(['stage/bg'])
    expect(r.sample(1050).scene).toBeNull()
  })

  it('restore applies the target directly and cuts running animations', () => {
    const r = new Reconciler()
    r.apply(live([bg('a')], [transition('stage/*', 'dissolve', 1000)]), 0)
    r.apply(live([bg('a'), hina()], [transition('stage/char:hina', 'dissolve', 1000)]), 0)
    r.apply(
      { mode: 'restore', nodes: [bg('c')], intents: [transition('stage/bg', 'dissolve', 1000)] },
      10,
    )
    const picture = r.sample(10)
    expect(picture.scene).toBeNull()
    expect(picture.sprites.map((s) => [s.id, s.alpha])).toEqual([['stage/bg', 1]])
    expect(picture.idle).toBe(true)
  })

  it('tweens moves from the current position and snaps without an intent', () => {
    const r = new Reconciler()
    r.apply(live([hina(400)]), 0)
    r.apply(
      live([hina(1400)], [{ kind: 'move', key: 'stage/char:hina', duration: 1000, at: 0 }]),
      0,
    )
    expect(r.sample(500).sprites[0]?.x).toBeCloseTo(900)
    r.apply(
      live([hina(400)], [{ kind: 'move', key: 'stage/char:hina', duration: 1000, at: 500 }]),
      500,
    )
    expect(r.sample(500).sprites[0]?.x).toBeCloseTo(900)
    expect(r.sample(1500).sprites[0]?.x).toBe(400)
    r.apply(live([hina(1500)]), 1600)
    expect(r.sample(1600).sprites[0]?.x).toBe(1500)
  })

  it('samples motions deterministically and ends them at t = 1', () => {
    const jump: Motion = {
      params: { height: { type: 'number', default: 40 } },
      duration: 400,
      sample: (t, p, rng) => ({ y: -Number(p.height) * Math.sin(Math.PI * t), x: rng() }),
    }
    const run = () => {
      const r = new Reconciler({ motions: { jump } })
      r.apply(live([hina()]), 0)
      r.apply(
        live(
          [hina()],
          [{ kind: 'motion', key: 'stage/char:hina', name: 'jump', args: [100], at: 0 }],
        ),
        0,
      )
      return r
    }
    const a = run().sample(200).sprites[0]
    const b = run().sample(200).sprites[0]
    expect(a?.y).toBeCloseTo(1080 - 100)
    expect(a?.x).toBe(b?.x)
    const r = run()
    expect(r.sample(400).sprites[0]?.y).toBeCloseTo(1080)
    expect(r.sample(401).idle).toBe(true)
  })

  it('warns once for unknown motions and transitions', () => {
    const warnings: string[] = []
    const r = new Reconciler({ warn: (m) => warnings.push(m) })
    r.apply(live([hina()], [transition('stage/char:hina', 'pixelate', 100)]), 0)
    const motion: StageIntent = {
      kind: 'motion',
      key: 'stage/char:hina',
      name: 'peek',
      args: [],
      at: 0,
    }
    r.apply(live([hina()], [motion, motion]), 0)
    expect(warnings).toEqual([
      "Transition 'pixelate' is not implemented; using dissolve",
      "Unknown motion 'peek'",
    ])
  })

  it('screen shake and flash decay to rest', () => {
    const r = new Reconciler()
    r.apply(
      live(
        [],
        [
          { kind: 'screen', name: 'shake', args: {}, duration: 0, at: 0 },
          {
            kind: 'screen',
            name: 'flash',
            args: { color: 'red', duration: 100 },
            duration: 100,
            at: 0,
          },
        ],
      ),
      0,
    )
    expect(r.sample(50).flash).toEqual({ color: 'red', alpha: 0.5 })
    expect(r.sample(50).shake.x).not.toBe(0)
    expect(r.sample(500)).toMatchObject({ flash: null, shake: { x: 0, y: 0 }, idle: true })
  })

  it('an immediate source change cancels a running cross-fade', () => {
    const r = new Reconciler()
    r.apply(live([hina()]), 0)
    r.apply(live([hina(960, 'h/b')], [transition('stage/char:hina', 'dissolve', 400, 0)]), 0)
    r.apply(live([hina(960, 'h/c')]), 100)
    expect(r.sample(100).sprites.map((s) => [s.id, s.alpha])).toEqual([['stage/char:hina', 1]])
  })

  it('a whole-stage transition removes nodes that were still fading out', () => {
    const r = new Reconciler()
    r.apply(live([bg('a'), hina()]), 0)
    r.apply(live([bg('a')], [transition('stage/char:hina', 'dissolve', 1000, 0)]), 0)
    r.apply(live([bg('b')], [transition('stage/*', 'dissolve', 1000, 100)]), 100)
    expect(r.sample(200).sprites.map((s) => s.id)).toEqual(['stage/bg'])
  })
})

it('keeps cross-dissolve coverage above 0.9 for overlapping pixels', () => {
  for (let i = 0; i <= 100; i++) {
    const [outgoing, incoming] = dissolveWeights(i / 100)
    expect(incoming + outgoing * (1 - incoming)).toBeGreaterThan(0.9)
  }
  expect(dissolveWeights(1)).toEqual([0, 1])
})
