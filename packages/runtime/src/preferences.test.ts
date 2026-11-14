import type { SettingDefinition } from '@hoshigraph/core'
import { expect, it } from 'vitest'
import { logicSettings, materializePreferences, validatePreference } from './preferences'

const settings: Record<string, SettingDefinition> = {
  textSpeed: { type: 'number', default: 30, min: 0, label: 'Text speed', logic: true },
  musicVolume: { type: 'number', default: 1, min: 0, max: 1, label: 'Music' },
  enabled: { type: 'bool', default: true, label: 'Enabled' },
  mode: { type: 'enum', default: 'a', values: ['a', 'b'], label: 'Mode' },
}
it('materializes missing defaults without overwriting saved preferences', () => {
  const saved = { textSpeed: 0, musicVolume: 0.3, legacy: true }
  const preferences = materializePreferences(settings, saved)
  expect(preferences).toEqual({ ...saved, enabled: true, mode: 'a' })
  expect(logicSettings(settings, preferences)).toEqual({ textSpeed: 0 })
  expect(materializePreferences(settings).textSpeed).toBe(30)
  expect(saved).toEqual({ textSpeed: 0, musicVolume: 0.3, legacy: true })
})
it('rejects unknown, out-of-range and wrongly typed preference changes', () => {
  for (const [name, value] of Object.entries({
    missing: 1,
    textSpeed: -1,
    musicVolume: 2,
    enabled: 1,
    mode: 'c',
  }))
    expect(() => validatePreference(settings, name, value)).toThrow()
  expect(() => validatePreference(settings, 'textSpeed', 0)).not.toThrow()
  expect(() => validatePreference(settings, '__proto__', {})).toThrow()
})
