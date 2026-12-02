import { definePlugin, type MountContext, plainText } from '@hoshigraph/plugin-sdk'
import { type CSSProperties, type PointerEvent, useLayoutEffect, useRef, useState } from 'react'
import { isOpen, loopingMenu } from '../lib/menu.ts'

type Rect = { x: number; y: number; w: number; h: number }
type Spot = { name: string; rect: Rect; chosen: boolean; select: () => void }

export type RoomProps = {
  spots: Spot[]
  /** The power is out: darken the room. */
  dark: boolean
  /** The player has a flashlight: light follows the pointer while dark. */
  light: boolean
}

// Background images are 1920×1080 and cover the visible area from its centre (like the stage).
const IMAGE = { w: 1920, h: 1080 }

/** Size of the layer in design pixels (its layout size, before the UI root's scale). */
function useLayerSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: IMAGE.w, h: IMAGE.h })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setSize({ w: element.offsetWidth, h: element.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, size }
}

/** Point-and-click room over the current background, with a flashlight while the power is out. */
function Room(props: RoomProps) {
  const { ref, size } = useLayerSize()
  const [pointer, setPointer] = useState({ x: size.w / 2, y: size.h / 2 })
  const scale = Math.max(size.w / IMAGE.w, size.h / IMAGE.h)
  const place = (rect: Rect): CSSProperties => ({
    left: size.w / 2 + (rect.x - IMAGE.w / 2) * scale,
    top: size.h / 2 + (rect.y - IMAGE.h / 2) * scale,
    width: rect.w * scale,
    height: rect.h * scale,
  })
  const track = (event: PointerEvent<HTMLDivElement>) => {
    // Pointer position in design pixels: undo the UI root's CSS scale.
    const box = event.currentTarget.getBoundingClientRect()
    const factor = box.width / size.w || 1
    setPointer({ x: (event.clientX - box.left) / factor, y: (event.clientY - box.top) / factor })
  }
  return (
    <div
      ref={ref}
      className="ng-room"
      data-dark={props.dark || undefined}
      data-light={(props.dark && props.light) || undefined}
      style={{ '--ng-x': `${pointer.x}px`, '--ng-y': `${pointer.y}px` } as CSSProperties}
      onPointerMove={track}
      onPointerDown={track}
    >
      <div className="ng-dark" aria-hidden="true" />
      {props.spots.map((spot) => (
        <button
          key={spot.name}
          type="button"
          className="ng-spot"
          style={place(spot.rect)}
          data-chosen={spot.chosen || undefined}
          onClick={spot.select}
        >
          <span className="ng-spot-name">{spot.name}</span>
        </button>
      ))}
    </div>
  )
}

function mount(ctx: MountContext): void {
  const dispatch = ctx.dispatch
  ctx.ui.mount('overlay.room', (v): RoomProps => {
    const rects = (v.args.spots ?? {}) as Record<string, Rect>
    // While an item body runs the room stays dark around the dialogue; only the hotspots go.
    const open = isOpen(v.parked)
    return {
      dark: v.args.dark === true,
      light: v.args.light === true,
      spots: !open
        ? []
        : v.items
            .filter((item) => item.if && !item.spent)
            .flatMap((item) => {
              const name = plainText(item.label)
              const rect = Object.hasOwn(rects, name) ? rects[name] : undefined
              if (!rect) return []
              return [
                {
                  name,
                  rect,
                  chosen: v.isRead(item.id),
                  select: () => dispatch({ kind: 'choice', item: item.id }),
                },
              ]
            }),
    }
  })
}

export default definePlugin({
  id: 'room',
  setup(api) {
    api.ui.slot('overlay.room', Room)
    api.command(
      'room',
      loopingMenu({
        ai: {
          description:
            'Point-and-click room: each item is a hotspot named after a key of `spots` (pixel rects on the 1920×1080 background); the room returns after an item body until `until` is true or a body jumps away.',
          pitfalls: [
            'An item whose label has no rect in `spots` is not clickable in the browser (headless runs still list it).',
          ],
        },
        args: {
          spots: { type: 'any', required: true },
          dark: { type: 'bool', default: false, reactive: true },
          light: { type: 'bool', default: false, reactive: true },
        },
        mount,
      }),
    )
  },
})
