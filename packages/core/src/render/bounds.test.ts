import { expect, it } from 'vitest'
import {
  computeViewport,
  DEVICES,
  edgesOutside,
  insetsInDesign,
  nodeBounds,
  SPRITE_PLACEHOLDER,
  type StageNode,
  stackSize,
} from '../index'

const vp = computeViewport(DEVICES.phone)
const node: StageNode = { key: 'sprite', src: 'hero', x: 200, y: 300 }
it('converts CSS insets with the same scale as the viewport', () => {
  expect(Object.values(DEVICES).map((d) => [d.screen.w, d.screen.h, d.dpr])).toEqual([
    [1920, 1080, 1],
    [1440, 1080, 1],
    [2520, 1080, 1],
    [844, 390, 2],
  ])
  expect(computeViewport({ screen: { w: 100, h: 100 } }).insets).toEqual({
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  })
  expect(vp.insets).toEqual({ top: 0, right: 47, bottom: 21, left: 47 })
  expect(insetsInDesign(vp).left).toBeCloseTo((47 * 1080) / 390)
})
it('positions resting sprites and covers, including placeholders', () => {
  expect(nodeBounds(node, { w: 40, h: 60 }, vp)).toEqual({ x: 180, y: 240, w: 40, h: 60 })
  expect(nodeBounds({ ...node, scale: 2, anchor: { x: 1, y: 0 } }, { w: 40, h: 60 }, vp)).toEqual({
    x: 120,
    y: 300,
    w: 80,
    h: 120,
  })
  expect(nodeBounds(node, null, vp)).toMatchObject(SPRITE_PLACEHOLDER)
  const bg = { ...node, x: 960, y: 540, fit: 'cover' as const, anchor: { x: 1, y: 1 } }
  expect(nodeBounds(bg, null, vp)).toEqual(nodeBounds(bg, { w: 1920, h: 1080 }, vp))
  expect(nodeBounds(bg, null, vp).h).toBeGreaterThan(vp.visible.h)
  for (const src of ['black', ['white'], '#abc', '#aBc123']) {
    expect(nodeBounds({ ...bg, src, fit: 'none' }, { w: 1, h: 1 }, vp)).toEqual(vp.visible)
  }
  expect(nodeBounds({ ...bg, src: 'white', scale: 2 }, null, vp).w).toBe(2 * vp.visible.w)
  expect(nodeBounds(bg, { w: 1, h: 1 }, vp)).toEqual({
    x: 960 - vp.visible.w / 2,
    y: 540 - vp.visible.w / 2,
    w: vp.visible.w,
    h: vp.visible.w,
  })
})
it('unions stack dimensions independently and tests edges in clockwise order with tolerance', () => {
  expect(stackSize([null, { w: 4, h: 8 }, { w: 9, h: 1 }])).toEqual({ w: 9, h: 8 })
  expect(stackSize([null])).toBeNull()
  const area = { x: 0, y: 0, w: 8, h: 8 }
  expect(edgesOutside({ x: -1, y: -1, w: 10, h: 10 }, area)).toEqual([
    'top',
    'right',
    'bottom',
    'left',
  ])
  expect(edgesOutside({ x: -0.5, y: -0.5, w: 9, h: 9 }, area)).toEqual([])
})
