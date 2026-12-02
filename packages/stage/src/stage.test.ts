import {
  computeViewport,
  nodeBounds,
  type Size,
  SPRITE_PLACEHOLDER,
  type StageNode,
} from '@hoshigraph/core'
import { Container, Graphics } from 'pixi.js'
import { expect, it } from 'vitest'
import { place } from './stage'

// D204: `hoshi layout` and the safe-area check use `nodeBounds`; the stage must draw the same box.
const viewports = [
  computeViewport({ screen: { w: 1920, h: 1080 } }),
  computeViewport({ screen: { w: 2520, h: 1080 } }),
  computeViewport({ screen: { w: 1440, h: 1080 } }),
  computeViewport({ screen: { w: 844, h: 390 } }),
]
const cases: { node: StageNode; layers: Size[] }[] = [
  {
    node: { key: 'bg', src: 'bg/room', x: 960, y: 540, fit: 'cover' },
    layers: [{ w: 1920, h: 1080 }],
  },
  {
    node: { key: 'bg', src: 'bg/narrow', x: 960, y: 540, fit: 'cover' },
    layers: [{ w: 1600, h: 1200 }],
  },
  {
    node: { key: 'char', src: ['a/base', 'a/face'], x: 480, y: 1080 },
    layers: [
      { w: 700, h: 1100 },
      { w: 400, h: 300 },
    ],
  },
  {
    node: { key: 'cg', src: 'cg', x: 100, y: 50, anchor: { x: 0, y: 0 }, scale: 0.5 },
    layers: [{ w: 800, h: 600 }],
  },
  // Missing sprite: the stage draws a placeholder of SPRITE_PLACEHOLDER's size.
  { node: { key: 'ghost', src: 'missing', x: 1440, y: 1080 }, layers: [] },
]

it.each(viewports.flatMap((viewport) => cases.map((item) => ({ viewport, ...item }))))(
  'draws $node.key at the nodeBounds box ($viewport.box.w×$viewport.box.h)',
  ({ viewport, node, layers }) => {
    const container = new Container()
    if (layers.length)
      for (const { w, h } of layers)
        container.addChild(new Graphics().rect(0, 0, w, h).fill('#fff'))
    else {
      // Like `spritePlaceholder`: its stroke and a long caption overhang the nominal size.
      const placeholder = new Container({ label: 'size:placeholder' })
      placeholder.addChild(new Graphics().rect(-2, -2, 564, 944).fill('#888'))
      placeholder.addChild(new Graphics().rect(-200, 400, 960, 60).fill('#fff'))
      container.addChild(placeholder)
    }
    place(
      container,
      {
        id: node.key,
        key: node.key,
        node,
        x: node.x,
        y: node.y,
        scale: node.scale ?? 1,
        rotate: 0,
        alpha: 1,
      },
      viewport.visible,
    )
    // Measure the nominal rectangle (the layers' union, or the placeholder size) as placed.
    const nominal = layers.length
      ? { w: Math.max(...layers.map((l) => l.w)), h: Math.max(...layers.map((l) => l.h)) }
      : SPRITE_PLACEHOLDER
    container.updateLocalTransform()
    const a = container.localTransform.apply({ x: 0, y: 0 })
    const b = container.localTransform.apply({ x: nominal.w, y: nominal.h })
    const drawn = { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y }
    const size = layers.length
      ? { w: Math.max(...layers.map((l) => l.w)), h: Math.max(...layers.map((l) => l.h)) }
      : null
    const expected = nodeBounds(node, size, viewport)
    expect(drawn.x).toBeCloseTo(expected.x, 6)
    expect(drawn.y).toBeCloseTo(expected.y, 6)
    expect(drawn.width).toBeCloseTo(expected.w, 6)
    expect(drawn.height).toBeCloseTo(expected.h, 6)
  },
)

it('draws a solid color over the visible area like nodeBounds', () => {
  const viewport = computeViewport({ screen: { w: 2520, h: 1080 } })
  const node: StageNode = { key: 'bg', src: 'black', x: 960, y: 540 }
  const container = new Container()
  container.addChild(new Graphics().rect(0, 0, viewport.visible.w, viewport.visible.h).fill('#000'))
  container.label = 'size:cover'
  place(
    container,
    { id: 'bg', key: 'bg', node, x: 960, y: 540, scale: 1, rotate: 0, alpha: 1 },
    viewport.visible,
  )
  const drawn = container.getBounds()
  const expected = nodeBounds(node, null, viewport)
  expect([drawn.x, drawn.y, drawn.width, drawn.height]).toEqual([
    expected.x,
    expected.y,
    expected.w,
    expected.h,
  ])
})
