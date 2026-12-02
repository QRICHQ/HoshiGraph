/** DOM half of the layer stack: overlay, dialog, hud and system layers with slots. */
import type { MountedSlot, Viewport } from '@hoshigraph/core'
import type { ComponentType, CSSProperties, ReactNode } from 'react'
import { Choice } from './components/Choice'
import { InputBox } from './components/InputBox'
import { QuickMenu } from './components/QuickMenu'
import { Backlog } from './components/system/Backlog'
import { Confirm } from './components/system/Confirm'
import { Ending } from './components/system/Ending'
import { Gallery } from './components/system/Gallery'
import { SaveLoad } from './components/system/SaveLoad'
import { Settings } from './components/system/Settings'
import { Splash } from './components/system/Splash'
import { SystemMenu } from './components/system/SystemMenu'
import { Title } from './components/system/Title'
import { Textbox } from './components/Textbox'
import { HostContext, type UiHost } from './host'
import { viewportStyle } from './viewport'

// Slot components receive arbitrary props from producers; each slot's contract is typed at the producer.
// biome-ignore lint/suspicious/noExplicitAny: heterogeneous slot registry
export type SlotComponents = Record<string, ComponentType<any>>

/** Default components; `api.ui.slot` replacements are merged over these by the shell. */
export const defaultSlots: SlotComponents = {
  'dialog.textbox': Textbox,
  'dialog.choice': Choice,
  'dialog.input': InputBox,
  'hud.quickmenu': QuickMenu,
  'system.splash': Splash,
  'system.title': Title,
  'system.menu': SystemMenu,
  'system.saveload': SaveLoad,
  'system.settings': Settings,
  'system.gallery': Gallery,
  'system.backlog': Backlog,
  'system.ending': Ending,
  'system.confirm': Confirm,
}

const LAYERS = ['overlay', 'dialog', 'hud', 'system'] as const
type Layer = (typeof LAYERS)[number]
function layerOf(slot: string): Layer {
  const prefix = slot.slice(0, slot.indexOf('.'))
  return (LAYERS as readonly string[]).includes(prefix) ? (prefix as Layer) : 'dialog'
}

export interface UiRootProps {
  host: UiHost
  viewport: Viewport
  /** View-projected slots followed by slots mounted by waiting instances. */
  mounted: readonly MountedSlot[]
  /** Shell-owned slots (quick menu, system screens), keyed for React. */
  shell?: readonly { key: string; slot: string; props: unknown }[]
  slots?: SlotComponents
}

export function UiRoot(props: UiRootProps): ReactNode {
  const slots = props.slots ?? defaultSlots
  const occurrences = new Map<string, number>()
  const entries = [
    ...props.mounted.flatMap((m) => {
      // A sibling slot appearing or disappearing must not remount this component.
      const key = `${m.instance}:${m.slot}`
      const occurrence = occurrences.get(key) ?? 0
      occurrences.set(key, occurrence + 1)
      return m.props === null ? [] : [{ key: `${key}:${occurrence}`, slot: m.slot, props: m.props }]
    }),
    ...(props.shell ?? []),
  ]
  // System screens are modal: everything beneath the topmost one is inert, so Tab and clicks
  // cannot reach a covered choice or menu entry while the game is paused.
  const system = entries.filter((entry) => layerOf(entry.slot) === 'system')
  const top = system.at(-1)
  return (
    <HostContext value={props.host}>
      <div className="hg-ui" style={viewportStyle(props.viewport) as CSSProperties}>
        {LAYERS.map((layer) => (
          <div
            key={layer}
            className={`hg-layer hg-layer-${layer}`}
            inert={top !== undefined && layer !== 'system'}
          >
            {entries
              .filter((entry) => layerOf(entry.slot) === layer)
              .map((entry) => (
                // The host takes no layout; it marks covered system screens inert and names the
                // slot for `hoshi layout`.
                <div
                  key={entry.key}
                  className="hg-slot-host"
                  data-hg-slot={entry.slot}
                  inert={layer === 'system' && entry !== top}
                >
                  <Slot slots={slots} slot={entry.slot} props={entry.props} />
                </div>
              ))}
          </div>
        ))}
      </div>
    </HostContext>
  )
}

function Slot(props: { slots: SlotComponents; slot: string; props: unknown }): ReactNode {
  const Component = props.slots[props.slot]
  return Component ? <Component {...(props.props as object)} /> : <MissingSlot slot={props.slot} />
}

function MissingSlot({ slot }: { slot: string }): ReactNode {
  return <div className="hg-missing-slot">No component for slot '{slot}'</div>
}
