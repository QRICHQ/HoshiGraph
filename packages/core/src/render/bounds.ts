import type { StageNode } from './types'
import { DESIGN, type Rect, type Size, type Viewport } from './viewport'

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
/** Reserved background names that mean a solid color instead of a file. */
export function solidColor(name: string): string | undefined {
  if (name === 'black') return '#000000'
  if (name === 'white') return '#ffffff'
  return COLOR.test(name) ? name : undefined
}

export function nodeSolidColor(node: StageNode): string | undefined {
  const src =
    typeof node.src === 'string' ? node.src : node.src.length === 1 ? node.src[0] : undefined
  return src === undefined ? undefined : solidColor(src)
}

export const SPRITE_PLACEHOLDER: Size = { w: 560, h: 940 }
export function stackSize(sizes: readonly (Size | null)[]): Size | null {
  const result = { w: 0, h: 0 }
  let found = false
  for (const size of sizes)
    if (size) {
      found = true
      result.w = Math.max(result.w, size.w)
      result.h = Math.max(result.h, size.h)
    }
  return found ? result : null
}

export function nodeBounds(
  node: StageNode,
  size: Size | null,
  { visible }: Pick<Viewport, 'visible'>,
): Rect {
  const color = nodeSolidColor(node)
  const cover = node.fit === 'cover' || !!color
  const natural = color ? visible : (size ?? (cover ? DESIGN : SPRITE_PLACEHOLDER))
  const scale =
    (node.scale ?? 1) * (cover ? Math.max(visible.w / natural.w, visible.h / natural.h) : 1)
  const w = scale * natural.w,
    h = scale * natural.h
  const anchor = cover ? { x: 0.5, y: 0.5 } : (node.anchor ?? { x: 0.5, y: 1 })
  return {
    x: node.x - anchor.x * w + Math.min(w, 0),
    y: node.y - anchor.y * h + Math.min(h, 0),
    w: Math.abs(w),
    h: Math.abs(h),
  }
}

/** Camera framing: the design point shown at the center of the visible area, and the zoom. */
export interface CameraView {
  x: number
  y: number
  zoom: number
}
/**
 * Frames `zoom` around `focus` (default: the visible center). Zoom below 1 is treated as 1, and
 * the frame stays inside `visible`, so a zoomed stage never shows past the edges of its backdrop.
 */
export function cameraView(
  visible: Rect,
  zoom: number,
  focus?: { x: number; y: number } | null,
): CameraView {
  const z = Number.isFinite(zoom) && zoom > 1 ? zoom : 1
  const halfW = visible.w / (2 * z),
    halfH = visible.h / (2 * z)
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
  return {
    x: clamp(
      focus?.x ?? visible.x + visible.w / 2,
      visible.x + halfW,
      visible.x + visible.w - halfW,
    ),
    y: clamp(
      focus?.y ?? visible.y + visible.h / 2,
      visible.y + halfH,
      visible.y + visible.h - halfH,
    ),
    zoom: z,
  }
}
/** Where a design-space box is drawn under a camera view. */
export function applyCamera(box: Rect, view: CameraView, visible: Rect): Rect {
  const cx = visible.x + visible.w / 2,
    cy = visible.y + visible.h / 2
  return {
    x: (box.x - view.x) * view.zoom + cx,
    y: (box.y - view.y) * view.zoom + cy,
    w: box.w * view.zoom,
    h: box.h * view.zoom,
  }
}
/** The point a camera centers on for a character box: horizontally centered, at face height. */
export function focusPoint(box: Rect): { x: number; y: number } {
  return { x: box.x + box.w / 2, y: box.y + box.h * 0.25 }
}

export type Edge = 'top' | 'right' | 'bottom' | 'left'
export function edgesOutside(box: Rect, area: Rect): Edge[] {
  const edges: Edge[] = []
  if (box.y < area.y - 0.5) edges.push('top')
  if (box.x + box.w > area.x + area.w + 0.5) edges.push('right')
  if (box.y + box.h > area.y + area.h + 0.5) edges.push('bottom')
  if (box.x < area.x - 0.5) edges.push('left')
  return edges
}
