import {
  dataTabButton,
  expect,
  GLYPH,
  indexRow,
  lensButton,
  named,
  noSidewaysScroll,
  openSchema,
  readable,
  sceneBox,
  sceneCanvas,
  test,
  type Locator,
  type Page,
} from './test'

/**
 * A narrow window keeps the Studio usable. The detail panel docks beside the canvas only while
 * the canvas keeps a usable width next to it; on a narrower window it floats over the canvas,
 * which keeps its whole width beneath, until it is closed. The bar keeps every crumb, the lens
 * switch and the Schema | Data switch on screen, and nothing scrolls sideways (narrower still, the
 * desktop app's window: `desktop-bar.spec.ts`).
 */

/** The narrowest canvas a docked panel leaves beside it (`CANVAS_FLOOR` in `panel-shell.tsx`). */
const CANVAS_FLOOR = 360

const width = async (locator: Locator) => (await locator.boundingBox())?.width ?? 0

const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/**
 * Waits for the camera to come to rest (two looks 150 ms apart agree), then requires `card`
 * wholly in the canvas the floating panel leaves uncovered: the panel never lies over the
 * selection it describes.
 */
async function restsBesidePanel(page: Page, card: Locator) {
  const panel = page.getByTestId('detail-panel')
  let last = ''
  await expect
    .poll(
      async () => {
        const [canvas, sheet, rect] = await Promise.all([
          sceneCanvas(page).boundingBox(),
          panel.boundingBox(),
          card.boundingBox(),
        ])
        const now = JSON.stringify([canvas, sheet, rect])
        const still = now === last
        last = now
        if (!still || !canvas || !sheet || !rect) return 'moving'
        const beside =
          rect.x >= canvas.x &&
          rect.x + rect.width <= sheet.x &&
          rect.y >= canvas.y &&
          rect.y + rect.height <= canvas.y + canvas.height
        return beside ? 'beside' : 'under or outside'
      },
      { intervals: [150] },
    )
    .toBe('beside')
}

test.describe('at 800 × 600', () => {
  test.use({ viewport: { width: 800, height: 600 } })

  test('the Inspector floats over the canvas, and the bar keeps its crumbs and lenses', async ({
    page,
  }) => {
    await openSchema(page)
    const canvas = sceneCanvas(page)
    const open = await width(canvas)
    expect(open).toBeGreaterThanOrEqual(CANVAS_FLOOR)

    await sceneBox(page, 'class.Invoice').click()
    const panel = page.getByTestId('detail-panel')
    await expect(panel.locator('[data-inspector-lens]')).toBeVisible()
    // too narrow to dock: the panel lies over the canvas, which keeps its width
    await expect(panel).toHaveAttribute('data-docked', 'false')
    expect(await width(canvas)).toBe(open)
    await noSidewaysScroll(page)

    // every crumb and every lens is on screen, and a lens still switches: the lens in use by
    // its name, the others by their glyph (their names stay their accessible names)
    // home is its symbol; the folder and the Domain keep a few letters of their names
    await readable(page, page.getByTestId('level-project'), GLYPH)
    // the folder crumb waits for the repository read, a few git commands, slow under load
    await expect(page.getByTestId('folder-crumb')).toBeVisible({ timeout: 30_000 })
    await named(page, page.getByTestId('folder-crumb'))
    await readable(page, page.getByTestId('level-domain'))
    await readable(page, lensButton(page, 'structure'))
    for (const lens of ['behavior', 'rules', 'views'] as const) {
      await readable(page, lensButton(page, lens), GLYPH)
      await expect(lensButton(page, lens)).toHaveAccessibleName(new RegExp(lens, 'i'))
    }
    await lensButton(page, 'behavior').click()
    await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
    await expect(panel).toBeVisible()
    await noSidewaysScroll(page)

    // and it is dismissed like a docked one, the canvas as wide as before
    await page.getByRole('button', { name: 'Close panel' }).click()
    await expect(panel).toHaveCount(0)
    expect(await width(canvas)).toBe(open)
  })

  test('the Domain tabs keep the one in use by name, the others by their glyph, Live ones too', async ({
    page,
  }) => {
    await openSchema(page)
    // the data tabs are glyphs; Query, which reads the instance, is closed while Live is off
    for (const tab of ['query', 'access', 'scenarios'] as const) {
      await readable(page, dataTabButton(page, tab), GLYPH)
      await expect(dataTabButton(page, tab)).toHaveAccessibleName(new RegExp(tab, 'i'))
    }
    await expect(dataTabButton(page, 'query')).toBeDisabled()
    await readable(page, page.getByTestId('level-domain'))
    await noSidewaysScroll(page)

    // the Data level's tabs read alike: the one in use by name, the others by their glyph
    await dataTabButton(page, 'access').click()
    // the spec's first dataset read extracts it cold
    await expect(page.getByTestId('data-level')).toHaveAttribute('data-state', 'ready', {
      timeout: 60_000,
    })
    await readable(page, dataTabButton(page, 'access'))
    for (const tab of ['query', 'scenarios'] as const) {
      await readable(page, dataTabButton(page, tab), GLYPH)
      await expect(dataTabButton(page, tab)).toHaveAccessibleName(new RegExp(tab, 'i'))
    }
    await readable(page, lensButton(page, 'structure'), GLYPH)
    await readable(page, page.getByTestId('level-domain'))
    await noSidewaysScroll(page)

    // in Live, which reads no dataset, Scenarios are gone, and Query stands beside Access. No
    // instance holds this suite's root: Live is turned on as a Project remembers it.
    await page.evaluate(() =>
      localStorage.setItem(
        'studio.project',
        JSON.stringify({ state: { mode: 'live', instances: {} }, version: 0 }),
      ),
    )
    await page.reload()
    await expect(dataTabButton(page, 'scenarios')).toHaveCount(0)
    await expect(dataTabButton(page, 'query')).toBeEnabled()
    await readable(page, dataTabButton(page, 'query'), GLYPH)
    await readable(page, page.getByTestId('level-domain'))
    await noSidewaysScroll(page)
  })

  test('the floating Inspector never lies over the selection it describes', async ({ page }) => {
    await openSchema(page)
    await sceneBox(page, 'class.Invoice').click()
    const panel = page.getByTestId('detail-panel')
    await expect(panel).toHaveAttribute('data-docked', 'false')
    await restsBesidePanel(page, sceneBox(page, 'class.Invoice'))

    // a selection made while the panel floats is framed beside it
    await indexRow(page, 'class.Team').click()
    await expect(sceneBox(page, 'class.Team')).toHaveAttribute('data-selected', 'true')
    await restsBesidePanel(page, sceneBox(page, 'class.Team'))

    // and a panel widened over it moves the selection out from under it
    await page.getByRole('separator', { name: 'Resize detail panel' }).focus()
    await page.keyboard.press('End')
    await restsBesidePanel(page, sceneBox(page, 'class.Team'))
  })

  test('the Project level keeps its canvas toolbar clear of the panel opener', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('schema-level')).toBeVisible()
    await page.getByTestId('level-project').click()
    await expect(page.getByTestId('project-level')).toBeVisible()
    const opener = page.getByRole('button', { name: 'Project panel' })
    const panel = page.getByTestId('detail-panel')
    await expect(opener.or(panel)).toBeVisible()
    if (await opener.isVisible()) await opener.click()
    await expect(panel).toHaveAttribute('data-docked', 'false')
    await noSidewaysScroll(page)

    await page.getByRole('button', { name: 'Close panel' }).click()
    // the toolbar's corner control, the one the opener used to lie over
    const toolbar = sceneCanvas(page).locator(
      '[data-canvas-chrome] button[aria-label="Auto-arrange"]',
    )
    await expect(opener).toBeVisible()
    await expect(toolbar).toBeVisible()
    expect(overlap((await opener.boundingBox())!, (await toolbar.boundingBox())!)).toBe(false)
    await opener.click()
    await expect(page.getByTestId('detail-panel')).toBeVisible()
  })
})

test('a wide window docks the Inspector beside a canvas that keeps its floor', async ({ page }) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  const panel = page.getByTestId('detail-panel')
  await expect(panel).toHaveAttribute('data-docked', 'true')
  expect(await width(sceneCanvas(page))).toBeGreaterThanOrEqual(CANVAS_FLOOR)
  // widened as far as it goes, the panel still leaves the canvas its floor
  await page.getByRole('separator', { name: 'Resize detail panel' }).focus()
  await page.keyboard.press('End')
  await expect.poll(() => width(sceneCanvas(page))).toBe(CANVAS_FLOOR)
})
