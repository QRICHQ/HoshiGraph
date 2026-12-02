/** Viewport → CSS variables on the UI root (05 §2.3): anchoring lives in theme CSS, not JS. */
import { insetsInDesign, type Viewport } from '@hoshigraph/core'

export function viewportStyle(viewport: Viewport): Record<string, string | number> {
  const { visible, safe, box, scale } = viewport
  const insets = insetsInDesign(viewport)
  return {
    position: 'absolute',
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${visible.w}px`,
    height: `${visible.h}px`,
    transform: `scale(${scale})`,
    transformOrigin: '0 0',
    '--hg-scale': scale,
    '--hg-visible-width': `${visible.w}px`,
    '--hg-visible-height': `${visible.h}px`,
    // Safe area relative to the visible area's top-left corner, in design pixels.
    '--hg-safe-left': `${safe.x - visible.x}px`,
    '--hg-safe-top': `${safe.y - visible.y}px`,
    '--hg-safe-width': `${safe.w}px`,
    '--hg-safe-height': `${safe.h}px`,
    '--hg-safe-right': `${visible.x + visible.w - (safe.x + safe.w)}px`,
    '--hg-safe-bottom': `${visible.y + visible.h - (safe.y + safe.h)}px`,
    // Device insets (notches, rounded corners) in design pixels; UI anchored to an edge adds them.
    '--hg-inset-top': `${insets.top}px`,
    '--hg-inset-right': `${insets.right}px`,
    '--hg-inset-bottom': `${insets.bottom}px`,
    '--hg-inset-left': `${insets.left}px`,
  }
}
