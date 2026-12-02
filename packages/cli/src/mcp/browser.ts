import { launchBrowserServer } from '@hoshigraph/dev-server'

interface PooledBrowser {
  wsEndpoint(): string
  close(): Promise<void>
  once(event: 'close', listener: () => void): void
}

interface BrowserPool {
  endpoint(): Promise<string>
  acquire(): () => void
  close(): void
}

export function createBrowserPool(
  launch: () => Promise<PooledBrowser> = launchBrowserServer,
): BrowserPool {
  let browser: Promise<PooledBrowser> | undefined
  let idle: NodeJS.Timeout | undefined
  let active = 0
  function closeBrowser() {
    clearTimeout(idle)
    const closing = browser
    browser = undefined
    void closing?.then((server) => server.close()).catch(() => {})
  }
  function endpoint() {
    if (!browser) {
      browser = launch()
      const launching = browser
      launching
        .then((server) =>
          server.once('close', () => {
            if (browser === launching) browser = undefined
          }),
        )
        .catch(() => {
          if (browser === launching) browser = undefined
        })
    }
    return browser.then((server) => server.wsEndpoint())
  }
  function close() {
    process.off('beforeExit', close)
    process.stdin.off('end', close)
    closeBrowser()
  }
  process.once('beforeExit', close)
  process.stdin.once('end', close)
  return {
    endpoint,
    acquire() {
      clearTimeout(idle)
      active++
      return () => {
        if (--active === 0 && browser) idle = setTimeout(closeBrowser, 300_000).unref()
      }
    },
    close,
  }
}
