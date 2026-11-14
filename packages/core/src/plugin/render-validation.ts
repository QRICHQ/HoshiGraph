import type { Motion, SettingDefinition } from '../render/types'

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function matches(type: unknown, value: unknown): boolean {
  return type === 'number'
    ? typeof value === 'number' && Number.isFinite(value)
    : type === 'string'
      ? typeof value === 'string'
      : type === 'bool' && typeof value === 'boolean'
}
export function settingProblem(def: SettingDefinition): string | undefined {
  if (!record(def)) return 'definition must be an object'
  if (!['number', 'bool', 'enum'].includes(def.type)) return 'invalid setting type'
  if (typeof def.label !== 'string') return 'label must be a string'
  if (def.group !== undefined && typeof def.group !== 'string') return 'group must be a string'
  if (def.logic !== undefined && typeof def.logic !== 'boolean') return 'logic must be a boolean'
  if (def.valueLabels !== undefined) {
    if (def.type !== 'enum') return 'valueLabels is only valid for enum settings'
    if (!record(def.valueLabels)) return 'valueLabels must be a mapping of strings'
    for (const [key, label] of Object.entries(def.valueLabels))
      if (typeof label !== 'string' || !Array.isArray(def.values) || !def.values.includes(key))
        return 'valueLabels keys must be enum values and labels must be strings'
  }
  if (def.type === 'enum') {
    if (!Array.isArray(def.values) || !def.values.every((v) => typeof v === 'string'))
      return 'enum values must be strings'
    if (typeof def.default !== 'string' || !def.values.includes(def.default))
      return 'enum default must be in values'
  } else if (!matches(def.type, def.default)) return 'default must match the setting type'
  for (const key of ['min', 'max', 'step'] as const)
    if (def[key] !== undefined && !matches('number', def[key])) return `${key} must be finite`
  if (def.step !== undefined && def.step <= 0) return 'step must be positive'
  if (def.min !== undefined && def.max !== undefined && def.min > def.max)
    return 'min must not exceed max'
  if (
    def.type === 'number' &&
    typeof def.default === 'number' &&
    ((def.min !== undefined && def.default < def.min) ||
      (def.max !== undefined && def.default > def.max))
  )
    return 'default must be within min and max'
}
export function motionProblem(def: Motion | Readonly<Record<string, never>>): string | undefined {
  if (!record(def)) return 'definition must be an object'
  if (Object.keys(def).length === 0) return
  if (typeof def.duration !== 'number' || !Number.isFinite(def.duration) || def.duration < 0)
    return 'duration must be finite and non-negative'
  if (typeof def.sample !== 'function') return 'sample must be a function'
  if (def.loop !== undefined && typeof def.loop !== 'boolean') return 'loop must be a boolean'
  if (def.params !== undefined) {
    if (!record(def.params)) return 'params must be a mapping'
    for (const [name, param] of Object.entries(def.params)) {
      if (!record(param) || !['number', 'string', 'bool'].includes(String(param.type)))
        return `invalid parameter type: ${name}`
      if (param.default !== undefined && !matches(param.type, param.default))
        return `default must match the parameter type: ${name}`
    }
  }
}
