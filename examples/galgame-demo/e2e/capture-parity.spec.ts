/**
 * `hoshi screenshot` parity (M2 done criterion 11): a save made in the built game, rendered by the
 * capture page, must look like the game itself at every device ratio. The pixel comparison uses
 * zero insets on both sides (headless Chromium has no notch); a second capture with the device's
 * insets checks the inset-aware anchoring numerically.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  computeViewport,
  DEVICES,
  type DeviceId,
  insetsInDesign,
  type SaveData,
} from '@hoshigraph/core'
import { capture, createCaptureServer } from '@hoshigraph/dev-server'
import { type Browser, expect, type Page, test } from '@playwright/test'
import { startAtUmbrellaChoice } from './game'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const noInsets = { top: 0, right: 0, bottom: 0, left: 0 }
/** Share of pixels allowed to differ by more than a small amount (antialiasing, text hinting). */
const TOLERANCE = 0.005

let server: Awaited<ReturnType<typeof createCaptureServer>>
test.beforeAll(async () => {
  server = await createCaptureServer({ root })
})
test.afterAll(async () => {
  await server?.close()
})

for (const id of Object.keys(DEVICES) as DeviceId[]) {
  test(`capture matches the game at ${id}`, async ({ browser, baseURL }) => {
    const device = { ...DEVICES[id], insets: noInsets }
    const context = await browser.newContext({
      baseURL,
      viewport: { width: device.screen.w, height: device.screen.h },
      deviceScaleFactor: device.dpr,
    })
    try {
      const page = await context.newPage()
      await startAtUmbrellaChoice(page)
      const save = await saveToFirstSlot(page)
      // Away from every button, so no hover state differs.
      await page.mouse.move(0, 0)
      const game = await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' })

      const captured = await capture(browser as unknown as Parameters<typeof capture>[0], {
        url: server.url,
        device,
        image: true,
        frame: { save, insets: noInsets },
      })
      expect(captured.diagnostics).toEqual([])
      expect(captured.slots.map((slot) => slot.slot)).toEqual(['dialog.choice', 'hud.quickmenu'])
      if (!captured.png) throw new Error('Capture returned no image')
      expect(await differingShare(browser, game, captured.png)).toBeLessThan(TOLERANCE)

      // With the device's own insets (only the phone has any), edge-anchored UI moves clear of
      // them: the theme puts the quick menu 32px from the right edge, plus the inset.
      const insets = DEVICES[id].insets
      const notched = await capture(browser as unknown as Parameters<typeof capture>[0], {
        url: server.url,
        device: DEVICES[id],
        image: false,
        frame: { save, insets },
      })
      const viewport = computeViewport({ screen: device.screen, insets })
      const menu = notched.slots.find((slot) => slot.slot === 'hud.quickmenu')?.box
      if (!menu) throw new Error('No quick menu slot')
      const right = viewport.visible.x + viewport.visible.w - 32 - insetsInDesign(viewport).right
      expect(menu.x + menu.w).toBeCloseTo(right, 0)
    } finally {
      await context.close()
    }
  })
}

/** Saves through the quick menu, returns to the game, and reads the save back from IndexedDB. */
async function saveToFirstSlot(page: Page): Promise<SaveData> {
  await page.locator('.hg-quickmenu').getByRole('button', { name: '存档' }).click()
  const slot = page.locator('.hg-saveload .hg-slot').first()
  await slot.click()
  await expect(slot.locator('time')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.hg-saveload')).toHaveCount(0)
  return page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((db) => db.name?.startsWith('hoshigraph:'))
    if (!name?.name) throw new Error('No game database')
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name.name as string)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const stored = await new Promise<{ save: unknown }>((resolve, reject) => {
      const request = db.transaction('saves').objectStore('saves').get(0)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return stored.save as SaveData
  })
}

/** Compares two PNGs of equal size in a blank page; a channel off by more than 24 counts. */
async function differingShare(browser: Browser, a: Buffer, b: Buffer): Promise<number> {
  const page = await browser.newPage()
  try {
    return await page.evaluate(
      async ([first, second]) => {
        const decode = async (base64: string) => {
          const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob()
          const bitmap = await createImageBitmap(blob)
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
          const context = canvas.getContext('2d')
          if (!context) throw new Error('No 2D context')
          context.drawImage(bitmap, 0, 0)
          return context.getImageData(0, 0, bitmap.width, bitmap.height)
        }
        const [x, y] = await Promise.all([decode(first), decode(second)])
        if (x.width !== y.width || x.height !== y.height)
          throw new Error(`Size differs: ${x.width}×${x.height} vs ${y.width}×${y.height}`)
        let differing = 0
        for (let i = 0; i < x.data.length; i += 4)
          for (let c = 0; c < 3; c++)
            if (Math.abs((x.data[i + c] ?? 0) - (y.data[i + c] ?? 0)) > 24) {
              differing++
              break
            }
        return differing / (x.width * x.height)
      },
      [a.toString('base64'), b.toString('base64')] as const,
    )
  } finally {
    await page.close()
  }
}
