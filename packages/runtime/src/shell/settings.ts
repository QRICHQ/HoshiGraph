/** Builds `system.settings` props from registered settings and current preferences (D170). */
import type { JsonObject, JsonValue, ReadonlyJson, SettingDefinition } from '@hoshigraph/core'
import type { SettingItem, SettingsProps } from '@hoshigraph/plugin-sdk'

export function settingGroups(
  settings: Readonly<Record<string, SettingDefinition>>,
  preferences: ReadonlyJson<JsonObject>,
  set: (name: string, value: JsonValue) => void,
  extra: SettingsProps['groups'] = [],
): SettingsProps['groups'] {
  const groups = new Map<string | null, SettingItem[]>()
  for (const [name, def] of Object.entries(settings)) {
    const item = settingItem(name, def, preferences[name] ?? def.default, (value) =>
      set(name, value),
    )
    if (!item) continue
    const group = def.group ?? null
    groups.set(group, [...(groups.get(group) ?? []), item])
  }
  return [...[...groups].map(([name, items]) => ({ name, items })), ...extra]
}

function settingItem(
  name: string,
  def: SettingDefinition,
  value: ReadonlyJson<JsonValue>,
  set: (value: JsonValue) => void,
): SettingItem | null {
  const base = { name, label: def.label, set }
  switch (def.type) {
    case 'number': {
      // A slider needs both ends; an unbounded number has no sensible default control.
      if (def.min === undefined || def.max === undefined || typeof value !== 'number') return null
      return { ...base, type: 'number', value, min: def.min, max: def.max, step: def.step ?? 1 }
    }
    case 'bool':
      return typeof value === 'boolean' ? { ...base, type: 'bool', value } : null
    case 'enum':
      return typeof value === 'string'
        ? {
            ...base,
            type: 'enum',
            value,
            options: (def.values ?? []).map((v) => ({
              value: v,
              label: def.valueLabels?.[v] ?? v,
            })),
          }
        : null
  }
}
