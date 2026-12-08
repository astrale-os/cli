import { STUDIO_HOST_CHROME } from '@shared/contracts/launch'

import {
  expect,
  lensButton,
  named,
  noSidewaysScroll,
  openSchema,
  readable,
  test,
  type Locator,
  type Page,
} from './test'

/**
 * The desktop app's window: WebKit, its controls drawn over the bar's start, and at 200% zoom
 * hardly 640 px wide. The bar holds without scrolling or overlapping: the breadcrumb clears the
 * window controls and keeps its names, and the Domain tabs fold into the one in use, which opens
 * them all (`client/src/studio/bar/fold.ts`).
 */

/** The room the desktop app keeps at the bar's start for its window controls. */
const TRAFFIC_LIGHTS = 78

/** `a` ends before `b` starts, along the bar. */
async function before(a: Locator, b: Locator) {
  const [left, right] = [(await a.boundingBox())!, (await b.boundingBox())!]
  expect(left.x + left.width).toBeLessThanOrEqual(right.x)
}

/** Opens the Schema level as the desktop app does: its window controls over the bar's start. */
async function openInApp(page: Page) {
  await page.addInitScript(({ key, inset }) => Reflect.set(window, key, { insetStart: inset }), {
    key: STUDIO_HOST_CHROME,
    inset: TRAFFIC_LIGHTS,
  })
  await openSchema(page)
  // the folder crumb waits for the repository read, a few git commands, slow under load
  await expect(page.getByTestId('folder-crumb')).toBeVisible({ timeout: 30_000 })
  await noSidewaysScroll(page)
  // left to right, nothing over anything: the window controls, then the breadcrumb's names
  const home = page.getByTestId('level-project')
  expect((await home.boundingBox())!.x).toBeGreaterThanOrEqual(TRAFFIC_LIGHTS)
  await named(page, page.getByTestId('folder-crumb'))
  await readable(page, page.getByTestId('level-domain'))
}

test.describe('in the desktop app, at 880 × 600', () => {
  test.use({ viewport: { width: 880, height: 600 } })

  test('the bar keeps every tab, the one in use by name, beside whole names', async ({ page }) => {
    await openInApp(page)
    await expect(page.getByTestId('tab-menu')).toBeHidden()
    await readable(page, lensButton(page, 'structure'))
    await before(page.getByTestId('level-domain'), page.getByTestId('lens-switch'))
    await before(page.getByTestId('lens-switch'), page.getByTestId('live-button'))
  })
})

test.describe('in the desktop app, at 640 × 480', () => {
  test.use({ viewport: { width: 640, height: 480 } })

  test('the bar folds its tabs into the one in use, clear of the window controls and the breadcrumb', async ({
    page,
  }) => {
    await openInApp(page)
    const menu = page.getByTestId('tab-menu')
    await expect(menu).toBeVisible()
    await expect(lensButton(page, 'structure')).toBeHidden()
    await before(page.getByTestId('level-domain'), menu)
    await before(menu, page.getByTestId('live-button'))

    // the tab in use opens them all; what Live closes is listed, greyed, with why
    await expect(menu).toHaveAccessibleName('Structure: switch tab')
    await menu.click()
    const list = page.getByRole('menu', { name: 'Domain tabs' })
    await expect(list.getByRole('menuitemradio')).toHaveCount(7)
    await expect(list.getByRole('menuitemradio', { name: /Structure/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await expect(list.getByRole('menuitemradio', { name: /Query/ })).toBeDisabled()
    await expect(list).toContainText('Turn Live on to read the instance')
    await list.getByRole('menuitemradio', { name: /Behavior/ }).click()
    await expect(list).toBeHidden()
    await expect(menu).toHaveAccessibleName('Behavior: switch tab')
    await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
    await noSidewaysScroll(page)
  })
})
