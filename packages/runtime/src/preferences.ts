import {
  isJsonValue,
  type JsonObject,
  type JsonValue,
  type SettingDefinition,
} from '@hoshigraph/core'

export type Settings = Readonly<Record<string, SettingDefinition>>
const shellSettings: Settings = {
  autoDelay: {
    type: 'number',
    default: 1500,
    min: 500,
    max: 5000,
    step: 100,
    label: '自动间隔（毫秒）',
    group: '播放',
  },
  skipUnread: { type: 'bool', default: false, label: '快进未读', group: '播放' },
}
export function sessionSettings(pluginSettings: Settings): Settings {
  for (const name of Object.keys(shellSettings))
    if (Object.hasOwn(pluginSettings, name))
      throw new Error(`Plugin setting ${name} conflicts with a built-in shell setting`)
  return Object.freeze({ ...pluginSettings, ...shellSettings })
}
export function materializePreferences(settings: Settings, saved: JsonObject = {}): JsonObject {
  return {
    ...Object.fromEntries(
      Object.entries(settings).map(([name, setting]) => [name, structuredClone(setting.default)]),
    ),
    ...structuredClone(saved),
  }
}
export function logicSettings(settings: Settings, preferences: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(preferences).filter(([name]) => settings[name]?.logic))
}
export function validatePreference(settings: Settings, name: string, value: JsonValue): void {
  const def = Object.hasOwn(settings, name) ? settings[name] : undefined
  if (
    !def ||
    !isJsonValue(value) ||
    (def.type === 'number' &&
      (typeof value !== 'number' ||
        (def.min !== undefined && value < def.min) ||
        (def.max !== undefined && value > def.max))) ||
    (def.type === 'bool' && typeof value !== 'boolean') ||
    (def.type === 'enum' && (typeof value !== 'string' || !def.values?.includes(value)))
  )
    throw new RangeError(`Invalid preference ${name}`)
}
