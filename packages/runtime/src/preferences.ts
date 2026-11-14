import {
  isJsonValue,
  type JsonObject,
  type JsonValue,
  type SettingDefinition,
} from '@hoshigraph/core'

export type Settings = Readonly<Record<string, SettingDefinition>>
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
