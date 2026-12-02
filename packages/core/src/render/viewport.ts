/** Viewport service math (05 §2): the single source of scale and design coordinates. */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface Size {
  w: number
  h: number
}
export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}
export type DeviceId = '16:9' | '4:3' | '21:9' | 'phone'
export interface DeviceSpec {
  id: DeviceId
  screen: Size
  dpr: number
  insets: Insets
}
const zero = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 })
export const DEVICES: Readonly<Record<DeviceId, DeviceSpec>> = {
  '16:9': { id: '16:9', screen: { w: 1920, h: 1080 }, dpr: 1, insets: zero },
  '4:3': { id: '4:3', screen: { w: 1440, h: 1080 }, dpr: 1, insets: zero },
  '21:9': { id: '21:9', screen: { w: 2520, h: 1080 }, dpr: 1, insets: zero },
  phone: {
    id: 'phone',
    screen: { w: 844, h: 390 },
    dpr: 2,
    insets: { top: 0, right: 47, bottom: 21, left: 47 },
  },
}
export function insetsInDesign({ insets, scale }: Viewport): Insets {
  return {
    top: insets.top / scale,
    right: insets.right / scale,
    bottom: insets.bottom / scale,
    left: insets.left / scale,
  }
}
export type ScaleMode = 'extend' | 'contain' | 'cover'

export interface ViewportOptions {
  /** Screen size in CSS pixels. */
  screen: Size
  /** Design resolution; defaults to 1920×1080. */
  design?: Size
  insets?: Insets
  dpr?: number
  mode?: ScaleMode
  /** Supported aspect range for `extend`; outside it the view is letterboxed. Defaults to 4:3–21:9. */
  aspect?: { min: number; max: number }
}

export interface Viewport {
  insets: Insets
  design: Size
  /** Design pixels → CSS pixels. */
  scale: number
  dpr: number
  /** Safe area in design coordinates (always the full design rect). */
  safe: Rect
  /** Visible design area; larger than `safe` in extend mode. */
  visible: Rect
  /** The visible area's box on screen in CSS pixels (letterboxing lies outside it). */
  box: Rect
  /** CSS position of the design origin. */
  origin: { x: number; y: number }
}

export const DESIGN: Readonly<Size> = Object.freeze({ w: 1920, h: 1080 })

export function computeViewport(options: ViewportOptions): Viewport {
  const design = options.design ?? DESIGN
  const mode = options.mode ?? 'extend'
  const { w, h } = options.screen
  const aspect = options.aspect ?? { min: 4 / 3, max: 21 / 9 }
  const safe: Rect = { x: 0, y: 0, w: design.w, h: design.h }
  // The on-screen box: the whole screen, letterboxed to the supported aspect range.
  let boxW = w
  let boxH = h
  if (mode === 'extend') {
    const ratio = w / Math.max(h, 1)
    if (ratio > aspect.max) boxW = h * aspect.max
    else if (ratio < aspect.min) boxH = w / aspect.min
  } else if (mode === 'contain') {
    const scale = Math.min(w / design.w, h / design.h)
    boxW = design.w * scale
    boxH = design.h * scale
  }
  const scale =
    mode === 'cover'
      ? Math.max(w / design.w, h / design.h)
      : Math.min(boxW / design.w, boxH / design.h)
  const visibleW = boxW / scale
  const visibleH = boxH / scale
  const visible: Rect = {
    x: (design.w - visibleW) / 2,
    y: (design.h - visibleH) / 2,
    w: visibleW,
    h: visibleH,
  }
  const box: Rect = { x: (w - boxW) / 2, y: (h - boxH) / 2, w: boxW, h: boxH }
  return {
    design: { ...design },
    scale,
    insets: { ...(options.insets ?? zero) },
    dpr: options.dpr ?? 1,
    safe,
    visible,
    box,
    origin: { x: w / 2 - (design.w / 2) * scale, y: h / 2 - (design.h / 2) * scale },
  }
}

/** Screen (CSS) point → design coordinates. */
export function toDesign(
  viewport: Viewport,
  p: { x: number; y: number },
): { x: number; y: number } {
  return {
    x: (p.x - viewport.origin.x) / viewport.scale,
    y: (p.y - viewport.origin.y) / viewport.scale,
  }
}
