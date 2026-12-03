import { describe, expect, it } from 'vitest'
import { IDENTITY, isIdentity, mix, tintMatrix, weatherParticles } from './screen'

const visible = { x: 0, y: 0, w: 1920, h: 1080 }

describe('tintMatrix', () => {
  it('knows the presets and rejects unknown names', () => {
    for (const name of ['sepia', 'mono', 'night', 'dusk']) expect(tintMatrix(name)).toHaveLength(20)
    expect(tintMatrix('teal')).toBeNull()
    expect(tintMatrix('constructor')).toBeNull()
  })

  it('multiplies each channel by a #color', () => {
    const matrix = tintMatrix('#ff8000')
    expect(matrix?.[0]).toBeCloseTo(1)
    expect(matrix?.[6]).toBeCloseTo(128 / 255)
    expect(matrix?.[12]).toBe(0)
    expect(matrix?.[18]).toBe(1)
    expect(tintMatrix('#fff')).toEqual(IDENTITY)
  })

  it('mixes toward identity', () => {
    const night = tintMatrix('night') ?? []
    expect(isIdentity(mix(night, IDENTITY, 1))).toBe(true)
    expect(isIdentity(mix(night, IDENTITY, 0.5))).toBe(false)
  })
})

describe('weatherParticles', () => {
  it('is a pure function of time', () => {
    expect(weatherParticles('rain', 1234, visible)).toEqual(weatherParticles('rain', 1234, visible))
    expect(weatherParticles('snow', 99, visible)).toEqual(weatherParticles('snow', 99, visible))
    expect(weatherParticles('rain', 0, visible)).not.toEqual(weatherParticles('rain', 16, visible))
  })

  it('keeps particles over the visible area', () => {
    const wide = { x: -240, y: 0, w: 2400, h: 1080 }
    for (const kind of ['rain', 'snow'] as const)
      for (const p of weatherParticles(kind, 5000, wide)) {
        expect(p.x).toBeGreaterThanOrEqual(wide.x)
        expect(p.x).toBeLessThan(wide.x + wide.w)
        expect(p.y).toBeGreaterThanOrEqual(wide.y - 5)
        expect(p.y).toBeLessThanOrEqual(wide.y + wide.h + 70)
      }
  })
})
