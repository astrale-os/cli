import { STUDIO_HOST_CHROME } from '../shared/contracts/launch'
import { expect, test, type Page } from './test'

/**
 * What the computed style says of how an element moves the window, in an engine that reads
 * `-webkit-app-region` (Chromium's, an Electron app's); `undefined` in one that does not (WebKit's,
 * whose apps drag by `data-tauri-drag-region`).
 */
const appRegion = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) =>
      CSS.supports('-webkit-app-region', 'drag')
        ? getComputedStyle(element).getPropertyValue('-webkit-app-region')
        : undefined,
    )

/** `region` where the engine reads app regions; nothing to check where it does not. */
const expectRegion = async (page: Page, selector: string, region: string) => {
  const found = await appRegion(page, selector)
  if (found !== undefined) expect(found).toBe(region)
}

test('an app that draws its window controls over the page gets room for them, and the bar drags the window by its empty stretches alone', async ({
  page,
}) => {
  // what an app's initialization script does: before the page's own script, and before any <html>
  await page.addInitScript(
    (name) => Reflect.set(window, name, { insetStart: 84 }),
    STUDIO_HOST_CHROME,
  )
  await page.goto('/')
  const bar = page.locator('header').first()
  await expect(bar).toHaveAttribute('data-tauri-drag-region', '')
  await expect(page.locator('html')).toHaveAttribute('data-studio-host-chrome', '')
  // the app's 84 px, then the bar's own padding
  await expect(bar).toHaveCSS('padding-left', '96px')
  await expectRegion(page, 'header', 'drag')
  // the empty stretches drag; no control does
  await expect(bar.locator(':scope > [data-tauri-drag-region]')).toHaveCount(2)
  await expect(
    bar.locator('button[data-tauri-drag-region], a[data-tauri-drag-region]'),
  ).toHaveCount(0)
  await expectRegion(page, 'header button', 'no-drag')
  const first = await bar.locator('button').first().boundingBox()
  expect(first!.x).toBeGreaterThanOrEqual(84)
})

test('without one, as in a browser, the bar is the Studio’s own', async ({ page }) => {
  await page.goto('/')
  const bar = page.locator('header').first()
  await expect(bar).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-studio-host-chrome')
  await expect(page.locator('[data-tauri-drag-region]')).toHaveCount(0)
  await expect(bar).toHaveCSS('padding-left', '12px')
  await expectRegion(page, 'header', 'none')
})
