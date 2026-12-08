import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.STUDIO_E2E_PORT ?? 4397)
const baseURL = `http://127.0.0.1:${port}`
// A machine shared with other heavy jobs answers slowly: every wait stretches by this factor.
const patience = Number(process.env.STUDIO_E2E_PATIENCE ?? 1)

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  // The suite writes node positions, shut groups and comment threads into the
  // fixture, so it is not idempotent on its own. Clear those before each run —
  // here rather than in the server, which `reuseExistingServer` may not restart.
  globalSetup: './e2e/reset-state.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000 * patience,
  expect: { timeout: 5_000 * patience },
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // The desktop app's webview is WebKit, which differs from Chromium where the Studio leans on
      // the platform: the `Origin` a write carries, streamed fetches, the frames of a canvas. A
      // subset proves each on WebKit: the embedded page (a write, the events stream, the first
      // screen's reports), the canvas, a hidden window's first screen, and the top bar in the
      // app's narrow window.
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      testMatch: [
        'embedded.spec.ts',
        'studio.smoke.spec.ts',
        'first-screen.spec.ts',
        'desktop-bar.spec.ts',
      ],
    },
  ],
  webServer: {
    command: 'bun e2e/server.ts',
    url: `${baseURL}/api/project/domains`,
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
    env: { STUDIO_E2E_PORT: String(port) },
  },
})
