/** DOM half of the layer stack (05 §1): overlay, dialog, hud and system layers with slots. */
import type { MountedSlot, Viewport } from '@hoshigraph/core'
import type { ComponentType, CSSProperties, ReactNode } from 'react'
import { Choice } from './components/Choice'
import { InputBox } from './components/InputBox'
import { QuickMenu } from './components/QuickMenu'
import { SaveLoad } from './components/SaveLoad'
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
  'system.saveload': SaveLoad,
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
  /** Slots mounted by waiting instances, in mount order. */
  mounted: readonly MountedSlot[]
  /** Shell-owned slots (quick menu, system screens), keyed for React. */
  shell?: readonly { key: string; slot: string; props: unknown }[]
  slots?: SlotComponents
}

export function UiRoot(props: UiRootProps): ReactNode {
  const slots = props.slots ?? defaultSlots
  const entries = [
    ...props.mounted.flatMap((m, i) =>
      m.props === null
        ? []
        : [
            {
              key: `${m.instance}:${m.slot}:${i}`,
              slot: m.slot,
              props: m.props,
            },
          ],
    ),
    ...(props.shell ?? []),
  ]
  return (
    <HostContext value={props.host}>
      <div className="hg-ui" style={viewportStyle(props.viewport) as CSSProperties}>
        {LAYERS.map((layer) => (
          <div key={layer} className={`hg-layer hg-layer-${layer}`}>
            {entries
              .filter((entry) => layerOf(entry.slot) === layer)
              .map((entry) => {
                const Component = slots[entry.slot]
                if (!Component) return <MissingSlot key={entry.key} slot={entry.slot} />
                return <Component key={entry.key} {...(entry.props as object)} />
              })}
          </div>
        ))}
      </div>
    </HostContext>
  )
}

function MissingSlot({ slot }: { slot: string }): ReactNode {
  return <div className="hg-missing-slot">No component for slot '{slot}'</div>
}
