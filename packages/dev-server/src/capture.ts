import type { CaptureReport, DeviceSpec, HoshiCapture } from '@hoshigraph/core'
import { type Browser, type BrowserServer, chromium, type LaunchOptions } from 'playwright-core'

/**
 * Headless Chromium has no WebGL unless software rendering is allowed; without it the stage falls
 * back to a canvas renderer that cannot draw filters such as tint. Capture pages are the project's
 * own local game, so the software renderer's weaker isolation is acceptable here.
 */
const ARGS = ['--enable-unsafe-swiftshader']
async function launch<T>(start: (options: LaunchOptions) => Promise<T>) {
  try {
    return await start({ headless: true, args: ARGS })
  } catch (error) {
    let reason = error
    if (String(error).includes("Executable doesn't exist")) {
      try {
        return await start({ channel: 'chrome', headless: true, args: ARGS })
      } catch (error) {
        reason = error
      }
    }
    throw new Error(
      `Unable to launch Chromium. Run npx playwright install chromium or use hoshi layout --no-ui. ${String(reason)}`,
    )
  }
}
export function launchBrowser(endpoint?: string): Promise<Browser> {
  return endpoint ? chromium.connect(endpoint) : launch((options) => chromium.launch(options))
}
export function launchBrowserServer(): Promise<BrowserServer> {
  return launch((options) => chromium.launchServer(options))
}

export async function capture(
  browser: Browser,
  request: {
    url: string
    device: DeviceSpec
    width?: number
    image: boolean
    frame: Parameters<HoshiCapture['show']>[0] | Parameters<HoshiCapture['replay']>[0]
  },
): Promise<CaptureReport & { png?: Buffer }> {
  const { screen, dpr } = request.device
  const context = await browser.newContext({
    viewport: { width: screen.w, height: screen.h },
    deviceScaleFactor: request.width === undefined ? dpr : request.width / screen.w,
  })
  try {
    const page = await context.newPage()
    const diagnostics: { code: string; severity: 'error'; message: string }[] = []
    const issue = (message: string) =>
      diagnostics.push({ code: 'HS5402', severity: 'error', message })
    page.on('pageerror', (error) => issue(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') issue(message.text())
    })
    try {
      await page.goto(request.url)
      await page.waitForFunction(() => !!window.__hoshiCapture)
      const report = await page.evaluate(async (serialized) => {
        const frame = JSON.parse(serialized) as typeof request.frame

        const api = window.__hoshiCapture
        if (!api) throw new Error('Missing capture API')
        return 'save' in frame ? api.show(frame) : api.replay(frame)
      }, JSON.stringify(request.frame))
      const png = request.image
        ? await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' })
        : undefined
      return { slots: report.slots, diagnostics: [...report.diagnostics, ...diagnostics], png }
    } catch (error) {
      issue(String(error))
      return { slots: [], diagnostics, png: undefined }
    }
  } finally {
    await context.close()
  }
}
