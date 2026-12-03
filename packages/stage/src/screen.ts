/**
 * Pure helpers for whole-stage effects: tint color matrices and weather particles.
 * Weather is a function of time alone, so a capture and the live game draw the same frame.
 */
import type { Rect } from '@hoshigraph/core'
import type { Weather } from './present'

/** A 4×5 color matrix in row order (R, G, B, A rows; the fifth column is an offset). */
export type ColorMatrix = number[]

export const IDENTITY: ColorMatrix = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]

const SEPIA = rows([0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131])
const LUMA = [0.299, 0.587, 0.114]
const MONO = rows(LUMA, LUMA, LUMA)
const PRESETS: Record<string, ColorMatrix> = {
  sepia: SEPIA,
  mono: MONO,
  night: multiply([0.55, 0.62, 0.9], mix(IDENTITY, MONO, 0.5)),
  dusk: multiply([1.06, 0.84, 0.7], IDENTITY),
}
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/** The matrix for a tint preset or `#color`, or null when the name is unknown. */
export function tintMatrix(tint: string): ColorMatrix | null {
  const preset = Object.hasOwn(PRESETS, tint) ? PRESETS[tint] : undefined
  if (preset) return preset
  if (!HEX.test(tint)) return null
  const hex = tint.length === 4 ? [...tint.slice(1)].map((c) => c + c).join('') : tint.slice(1)
  const channel = (i: number) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255
  return multiply([channel(0), channel(1), channel(2)], IDENTITY)
}

export function mix(a: ColorMatrix, b: ColorMatrix, t: number): ColorMatrix {
  return a.map((value, i) => value + ((b[i] ?? 0) - value) * t)
}

export function isIdentity(matrix: ColorMatrix): boolean {
  return matrix.every((value, i) => Math.abs(value - (IDENTITY[i] ?? 0)) < 1e-4)
}

function rows(r: number[], g: number[], b: number[]): ColorMatrix {
  return [...r, 0, 0, ...g, 0, 0, ...b, 0, 0, 0, 0, 0, 1, 0]
}
function multiply([r, g, b]: number[], matrix: ColorMatrix): ColorMatrix {
  const scale = [r ?? 1, g ?? 1, b ?? 1, 1]
  return matrix.map((value, i) => value * (scale[Math.floor(i / 5)] ?? 1))
}

/** One rain streak (a segment ending at `x`, `y`) or one snowflake (a circle of radius `r`). */
export interface Particle {
  x: number
  y: number
  dx: number
  dy: number
  r: number
}

const COUNT: Record<Weather, number> = { rain: 160, snow: 120 }

/** Particle positions at `now` (logical ms) over the visible area. */
export function weatherParticles(kind: Weather, now: number, visible: Rect): Particle[] {
  const seconds = now / 1000
  const particles: Particle[] = []
  for (let i = 0; i < COUNT[kind]; i++) {
    const [a, b, c, d] = [unit(i, 1), unit(i, 2), unit(i, 3), unit(i, 4)]
    if (kind === 'rain') {
      const length = 40 + 30 * c
      const speed = 1.6 + 0.8 * d // screen heights per second
      const span = visible.h + length
      const y = visible.y + wrap(b + seconds * speed, 1) * span
      const slant = 0.18
      const x = visible.x + wrap(a * visible.w + slant * y, visible.w)
      particles.push({ x, y, dx: -slant * length, dy: -length, r: 2 })
    } else {
      const radius = 2 + 3 * c
      const speed = 0.08 + 0.1 * d
      const y = visible.y + wrap(b + seconds * speed, 1) * (visible.h + 2 * radius) - radius
      const sway = Math.sin(seconds * (0.6 + c) + a * Math.PI * 2) * (20 + 20 * d)
      const x = visible.x + wrap(a * visible.w + sway, visible.w)
      particles.push({ x, y, dx: 0, dy: 0, r: radius })
    }
  }
  return particles
}

function wrap(value: number, size: number): number {
  return ((value % size) + size) % size
}
/** Deterministic value in [0, 1) for particle `i` and property `k`. */
function unit(i: number, k: number): number {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
