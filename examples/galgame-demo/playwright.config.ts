import { defineConfig, type PlaywrightTestConfig } from '@playwright/test'

const port = 4179
const baseURL = `http://localhost:${port}/demo/`

const config: PlaywrightTestConfig = defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  workers: 2,
  use: {
    browserName: 'chromium',
    headless: true,
    // WebGL, as players have it; the default headless canvas fallback cannot draw filters.
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    baseURL,
    actionTimeout: 8_000,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `hoshi build --out e2e/.site/demo --frozen && node e2e/serve.mjs ${port}`,
    url: baseURL,
    timeout: 60_000,
  },
})

export default config
