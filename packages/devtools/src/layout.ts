/** Device frames (D179): pure geometry so the overlay and its tests agree on every size. */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export type DeviceId = 'free' | '16:9' | '4:3' | '21:9' | 'phone-landscape' | 'phone-portrait'
export interface Device {
  id: DeviceId
  label: string
  /** Aspect presets fit the available area. */
  ratio?: number
  /** Phone presets use real CSS pixels so text size reads as on the device. */
  size?: { w: number; h: number }
}

export const DEVICES: readonly Device[] = [
  { id: 'free', label: '自由' },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '21:9', label: '21:9', ratio: 21 / 9 },
  { id: 'phone-landscape', label: '手机横屏', size: { w: 844, h: 390 } },
  { id: 'phone-portrait', label: '手机竖屏', size: { w: 390, h: 844 } },
]
export const PANEL_WIDTH = 360
/** Space kept around a fixed-size frame so its edge stays visible. */
const MARGIN = 16

export function device(id: string | null | undefined): Device {
  return DEVICES.find((item) => item.id === id) ?? (DEVICES[0] as Device)
}

/**
 * Where the game element goes inside `area`: `w`×`h` is its CSS size and `scale` a visual
 * transform. A phone that does not fit keeps its real CSS pixels and is shrunk by `scale` instead,
 * so layout and text sizing stay those of the device (D179). `x`, `y` place the scaled box.
 */
export function frameRect(area: Rect, preset: Device): Rect & { scale: number } {
  if (!preset.ratio && !preset.size) return { ...area, scale: 1 }
  const room = { w: Math.max(1, area.w - 2 * MARGIN), h: Math.max(1, area.h - 2 * MARGIN) }
  let w: number, h: number
  let scale = 1
  if (preset.size) {
    ;({ w, h } = preset.size)
    scale = Math.min(1, room.w / w, room.h / h)
  } else {
    const ratio = preset.ratio as number
    const fit = Math.min(room.w, room.h * ratio)
    w = Math.max(1, Math.floor(fit))
    h = Math.max(1, Math.floor(fit / ratio))
  }
  return {
    x: Math.round(area.x + (area.w - w * scale) / 2),
    y: Math.round(area.y + (area.h - h * scale) / 2),
    w,
    h,
    scale,
  }
}
