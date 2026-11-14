/** Official motion presets as pure samplers (05 §4.3): offsets in design pixels and degrees. */
import type { Motion } from '@hoshigraph/plugin-sdk'

const amount = { type: 'number', default: 1 } as const
const strength = (p: Readonly<Record<string, unknown>>): number => {
  const value = p.strength
  if (value === 'small') return 0.5
  if (value === 'strong') return 1.6
  return typeof value === 'number' && Number.isFinite(value) ? value : 1
}

export const motions: Record<string, Motion> = {
  jump: {
    params: { strength: amount },
    duration: 420,
    sample: (t, p) => ({ y: -60 * strength(p) * Math.sin(Math.PI * t) }),
  },
  bounce: {
    params: { strength: amount },
    duration: 640,
    sample: (t, p) => ({ y: -50 * strength(p) * Math.abs(Math.sin(2 * Math.PI * t)) * (1 - t) }),
  },
  nod: {
    params: { times: amount },
    duration: 360,
    sample: (t, p) => {
      const times = Math.max(1, Math.round(Number(p.times) || 1))
      return { y: 18 * Math.sin(Math.PI * ((t * times) % 1)) }
    },
  },
  shake: {
    params: { strength: amount },
    duration: 480,
    sample: (t, p) => ({ x: 22 * strength(p) * Math.sin(t * Math.PI * 12) * (1 - t) }),
  },
  shiver: {
    params: { strength: amount },
    duration: 600,
    sample: (t, p, rng) => ({ x: (rng() - 0.5) * 10 * strength(p) * (1 - t) }),
  },
  sway: {
    params: { strength: amount },
    duration: 900,
    sample: (t, p) => ({ rotate: 3 * strength(p) * Math.sin(2 * Math.PI * t) * (1 - t) }),
  },
  shrink: {
    params: { scale: { type: 'number', default: 0.96 } },
    duration: 500,
    sample: (t, p) => ({ scale: 1 + ((Number(p.scale) || 0.96) - 1) * Math.sin(Math.PI * t) }),
  },
  peek_from_side: {
    duration: 600,
    sample: (t) => ({ x: 60 * (1 - t) ** 2, alpha: Math.min(1, 0.4 + t) }),
  },
}
