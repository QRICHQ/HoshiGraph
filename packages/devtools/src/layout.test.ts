import { expect, it } from 'vitest'
import { device, frameRect } from './layout'

const area = { x: 0, y: 0, w: 1600, h: 900 }

it('fills the area in free mode', () => {
  expect(frameRect(area, device('free'))).toEqual({ ...area, scale: 1 })
})

it('fits aspect presets inside the margin and centers them', () => {
  const rect = frameRect(area, device('4:3'))
  expect(rect.h).toBe(868)
  expect(rect.w).toBe(Math.floor((868 * 4) / 3))
  expect(rect.x).toBe(Math.round((1600 - rect.w) / 2))
  expect(rect.y).toBe(16)
  const wide = frameRect(area, device('21:9'))
  expect(wide.w).toBe(1568)
  expect(Math.abs(wide.w / wide.h - 21 / 9)).toBeLessThan(0.01)
})

it('keeps phones at real CSS pixels unless they do not fit', () => {
  expect(frameRect(area, device('phone-landscape'))).toMatchObject({
    w: 844,
    h: 390,
    scale: 1,
  })
  expect(frameRect(area, device('phone-portrait'))).toMatchObject({ w: 390, h: 844 })
  // Too small: still 390×844 CSS pixels, shrunk visually and centered.
  const portrait = frameRect({ x: 0, y: 0, w: 1200, h: 700 }, device('phone-portrait'))
  expect(portrait).toMatchObject({ w: 390, h: 844 })
  expect(portrait.scale).toBeCloseTo(668 / 844)
  expect(portrait.y).toBe(16)
  expect(portrait.x).toBe(Math.round((1200 - 390 * portrait.scale) / 2))
})

it('falls back to free for unknown saved ids', () => {
  expect(device('tablet').id).toBe('free')
  expect(device(undefined).id).toBe('free')
})
