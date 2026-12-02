import { DEVICES, type SaveData } from '@hoshigraph/core'
import { expect, it } from 'vitest'
import { capture, launchBrowser } from './capture'

it('captures a fresh phone page at the requested output width and collects browser diagnostics', async (ctx) => {
  const browser = await launchBrowser().catch((error) =>
    ctx.skip(`Chromium unavailable: ${error.message}`),
  )
  if (!browser) return
  try {
    const html = `<script>window.__hoshiCapture={show:async({insets})=>{console.error("fixture diagnostic");return {slots:[{slot:"dialog",box:{x:insets.left,y:0,w:innerWidth,h:innerHeight}}],diagnostics:[]}}}</script>`
    const result = await capture(browser, {
      url: `data:text/html,${encodeURIComponent(html)}`,
      device: DEVICES.phone,
      width: 422,
      image: true,
      frame: { save: {} as SaveData, insets: DEVICES.phone.insets },
    })
    expect(result.slots[0]?.box).toEqual({ x: 47, y: 0, w: 844, h: 390 })
    expect(result.diagnostics).toContainEqual({
      code: 'HS5402',
      severity: 'error',
      message: 'fixture diagnostic',
    })
    expect(result.png?.readUInt32BE(16)).toBe(422)
    expect(result.png?.readUInt32BE(20)).toBe(195)
  } finally {
    await browser.close()
  }
})
