import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { ATTACHMENT, FILE, INSTANCE, liveOnFixture } from './live-fixture'
import {
  dataTabButton,
  expect,
  indexRow,
  inspector,
  type Locator,
  openSchema,
  openSupportDesk,
  type Page,
  sceneBox,
  sceneCanvas,
  test,
} from './test'

/**
 * A file is a type of its own wherever the Studio shows one: the Schema reads `File`, what it
 * accepts opened on intent; a Node's file reads as its kind and size, never as the Ref the Kernel
 * stores. The fixture's `Invoice.attachment` holds a PDF or a PNG of up to 10 MB; the support desk's
 * invoice holds a 47 KB PDF. In Live, the fixture instance's `INV-001` holds a PDF of 1.2 KB.
 *
 * With `STUDIO_E2E_SHOTS` set to a folder, each state is saved there, in the light and the dark.
 */

const SHOTS = process.env.STUDIO_E2E_SHOTS

/**
 * The page as it stands, or only `target`, in the light and the dark; what `hide` selects is left
 * out of the picture alone.
 */
async function shot(
  page: Page,
  name: string,
  { target, hide }: { target?: Locator; hide?: string } = {},
): Promise<void> {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await page.waitForTimeout(150)
    await (target ?? page).screenshot({
      path: join(SHOTS, `${name}-${theme}.png`),
      ...(hide === undefined ? {} : { style: `${hide} { visibility: hidden !important; }` }),
    })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

test('a file Property reads `File`, and what it accepts only on intent', async ({ page }) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  const attachment = inspector(page).locator('[data-inspector-property="attachment"]')
  const type = attachment.locator('[data-file-type]')
  await expect(type).toHaveText('File')
  // the Ref's fields are never its rows
  await expect(attachment).not.toContainText(/digest|mediaType/)
  await expect(page.locator('[data-file-accepts]')).toHaveCount(0)

  await type.focus()
  const accepts = page.locator('[data-file-accepts]')
  await expect(accepts).toContainText('Up to 10 MB')
  await expect(accepts).toContainText('PDF')
  await expect(accepts).toContainText('PNG')
  await shot(page, 'schema-file')
})

/** Zoom in until the cards draw their property rows. */
async function near(page: Page): Promise<void> {
  const canvas = sceneCanvas(page)
  const zoomIn = canvas.locator('[data-canvas-chrome] button[aria-label="Zoom in"]')
  await expect(async () => {
    if ((await canvas.getAttribute('data-tier')) !== 'near') await zoomIn.click()
    await expect(canvas).toHaveAttribute('data-tier', 'near', { timeout: 500 })
  }).toPass()
}

test('a Node’s file reads as its kind and size, on its card and in its panel', async ({ page }) => {
  // the spec's one dataset read extracts it cold, building every Domain of the Project
  test.slow()
  await openSupportDesk(page)
  await indexRow(page, 'core.node.invoice-1').click()
  await near(page)
  const card = sceneBox(page, 'core.node.invoice-1')
  await expect(card).toContainText('PDF · 47 KB')
  await expect(card).not.toContainText('sha256')
  await shot(page, 'data-file-card', { target: card, hide: '[data-testid="data-identity"]' })

  const properties = page.locator('[data-data-panel] [data-data-properties]')
  const file = properties.locator('[data-file-value="application/pdf"]')
  await expect(file).toContainText('PDF')
  await expect(file).toContainText('47 KB')
  await expect(properties).not.toContainText('sha256')
  // a dataset holds the Ref alone: no bytes to save
  await expect(file.locator('[data-file-download]')).toHaveCount(0)
  await properties.scrollIntoViewIfNeeded()
  await shot(page, 'data-file-panel', { target: page.locator('[data-data-panel]') })
})

/** The fixture instance's `INV-001`, opened in Live's Finder. */
async function openInvoice(page: Page): Promise<Locator> {
  await openSchema(page)
  await dataTabButton(page, 'query').click()
  await expect(page.getByTestId('live-finder')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('finder-classes').getByText('Invoice', { exact: true }).click()
  await page.getByTestId('finder-nodes').getByText('INV-001').click()
  return page.getByTestId('finder-preview')
}

test('in Live, a Node’s file reads as itself, and its download saves it as the reader', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'finder')
  const preview = await openInvoice(page)
  const file = preview.locator('[data-file-value="application/pdf"]')
  await expect(file).toContainText('PDF')
  await expect(file).toContainText('1.2 KB')
  await expect(preview).not.toContainText('sha256')
  await shot(page, 'live-file')

  const saved = page.waitForEvent('download')
  await file.locator('[data-file-download]').click()
  expect((await saved).suggestedFilename()).toBe('INV-001 attachment.pdf')
  expect(seen.files).toEqual([{ instance: INSTANCE, node: 'i1', property: ATTACHMENT }])
})

test('in Live, where the Schema cannot say which Properties hold a file, a value reads as served', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'finder', { filesRefused: true })
  const preview = await openInvoice(page)
  // its read is tried again before it is given up on
  await expect(preview).toContainText(FILE.digest, { timeout: 15_000 })
  await expect(preview.locator('[data-file-value]')).toHaveCount(0)
})
