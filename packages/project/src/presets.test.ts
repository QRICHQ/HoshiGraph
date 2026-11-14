import { expect, it } from 'vitest'
import { parsePreset, serializePreset } from './presets'

it('round-trips the documented preset format including Unicode and nested JSON', () => {
  const preset = {
    from: 'walk_home',
    vars: { affection: 3, took_umbrella: true },
    slices: { inventory: { items: ['铜钥匙'] } },
    persistent: { endings: { normal: true } },
  }
  expect(parsePreset(serializePreset(preset))).toEqual(preset)
  expect(parsePreset('vars: {}\n')).toEqual({ vars: {} })
})
it.each([
  'vars: []',
  'from: 3',
  'unknown: {}',
  'vars: {a: 1, a: 2}',
  'vars: {a: .inf}',
  '&a {vars: *a}',
  'null',
])('rejects malformed presets: %s', (text) => {
  expect(() => parsePreset(text)).toThrow()
})
