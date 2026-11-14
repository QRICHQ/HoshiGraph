/** Default `system.settings`: generated from `api.setting` registrations (D170). */
import type { SettingItem, SettingsProps } from '@hoshigraph/plugin-sdk'
import type { CSSProperties, ReactNode } from 'react'
import { ScreenHeader } from './ScreenHeader'

export function Settings(props: SettingsProps): ReactNode {
  return (
    <div className="hg-screen hg-settings" data-hg-block="">
      <ScreenHeader title="设置" close={props.close} />
      <div className="hg-settings-body">
        {props.groups.map((group) => (
          <section key={group.name ?? ''} className="hg-settings-group">
            {group.name && <h3>{group.name}</h3>}
            {group.items.map((item) => (
              <div key={item.name} className="hg-setting" data-type={item.type}>
                <span className="hg-setting-label" id={`hg-setting-${item.name}`}>
                  {item.label}
                </span>
                <Control item={item} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}

function Control({ item }: { item: SettingItem }): ReactNode {
  const labelledBy = `hg-setting-${item.name}`
  switch (item.type) {
    case 'number': {
      const fill = item.max > item.min ? (item.value - item.min) / (item.max - item.min) : 0
      return (
        <div className="hg-slider">
          <input
            type="range"
            aria-labelledby={labelledBy}
            min={item.min}
            max={item.max}
            step={item.step}
            value={item.value}
            style={{ '--hg-fill': fill } as CSSProperties}
            onChange={(event) => item.set(Number(event.currentTarget.value))}
          />
          <output>{format(item.value, item.step)}</output>
        </div>
      )
    }
    case 'bool':
      return (
        <button
          type="button"
          role="switch"
          aria-labelledby={labelledBy}
          aria-checked={item.value}
          className="hg-switch"
          onClick={() => item.set(!item.value)}
        >
          <span className="hg-switch-knob" />
        </button>
      )
    case 'enum':
      return (
        <fieldset className="hg-segmented" aria-labelledby={labelledBy}>
          {item.options.map((option) => (
            <label key={option.value} data-checked={option.value === item.value || undefined}>
              <input
                type="radio"
                name={`hg-setting-${item.name}`}
                value={option.value}
                checked={option.value === item.value}
                onChange={() => item.set(option.value)}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
      )
  }
}

/** Shows as many decimals as the step has, so 0.05 steps read "0.35" and 1 steps read "30". */
function format(value: number, step: number): string {
  const decimals = (String(step).split('.')[1] ?? '').length
  return value.toFixed(Math.min(decimals, 3))
}
