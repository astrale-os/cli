import type { LiveCall } from '@shared/contracts/live'

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { INSTANCE, liveOnFixture, released, type Seen, viewAs } from './live-fixture'
import { dataTabButton, expect, openSchema, type Page, sceneBox, sceneCanvas, test } from './test'

/**
 * View as, against a fixture instance (`./live-fixture.ts`): once an identity is chosen, every Live
 * read is made as that identity, and the instance answers what it may see. How the server reads as
 * an identity is `server/instances/live.test.ts`'s.
 *
 * With `STUDIO_E2E_SHOTS` set to a folder, each state is saved there, in the light and the dark.
 */

const SHOTS = process.env.STUDIO_E2E_SHOTS
const THEMES = ['light', 'dark'] as const

/** The Live bar and what lies under it, in the light and the dark. */
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** Zoom in until the cards draw their badges. */
async function near(page: Page): Promise<void> {
  const canvas = sceneCanvas(page)
  const zoomIn = canvas.locator('[data-canvas-chrome] button[aria-label="Zoom in"]')
  await expect(async () => {
    if ((await canvas.getAttribute('data-tier')) === 'far') await zoomIn.click()
    await expect(canvas).not.toHaveAttribute('data-tier', 'far', { timeout: 500 })
  }).toPass()
}

const asOf = (seen: Seen, source: LiveCall['source']) =>
  seen.reads.filter((read) => read.call.source === source).map((read) => read.as ?? 'root')

test('viewed as an identity, the graph is counted as it may read it, and × views it as root again', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'graph')
  await openSchema(page)
  await dataTabButton(page, 'query').click()
  const graph = page.getByTestId('live-graph')
  const bar = page.locator('[data-live-bar="measure"]')

  // as root: every Ticket and Invoice counted
  await expect(graph).toHaveAttribute('data-state', 'measured', { timeout: 60_000 })
  await expect(sceneBox(page, 'class.Ticket')).toContainText('3')
  await expect(sceneBox(page, 'class.Invoice')).toContainText('2')
  await expect(page.getByTestId('viewing-as')).toHaveCount(0)
  expect(new Set(asOf(seen, 'graph'))).toEqual(new Set(['root']))

  await viewAs(page, 'ada', 'ada')
  const chip = page.getByTestId('viewing-as')
  await expect(chip).toContainText('Viewing as Ada Lovelace')
  await expect(chip).toHaveAttribute('data-viewer', 'ada')

  // as Ada: what she may read counted, what she may not said so, never counted as nothing
  await expect(graph).toHaveAttribute('data-state', 'measured')
  await expect(sceneBox(page, 'class.Ticket')).toContainText('1')
  await near(page)
  await expect(sceneBox(page, 'class.Invoice').locator('.scene-box-badges')).toHaveText('No access')
  await expect(bar).toContainText('1 Nodes')
  // every read since is hers, the Schema's included; who to view as is searched as root
  expect(asOf(seen, 'graph')).toContain('ada')
  expect(seen.schemaReads).toContain('ada')
  expect(new Set(asOf(seen, 'identities'))).toEqual(new Set(['root']))
  await shot(page, 'view-as-graph')

  // × views it as root again, and lets go of Ada's session: the server closes it
  const before = seen.reads.length
  const release = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/live/release')
  await page.getByTestId('viewing-as-clear').click()
  await expect(chip).toHaveCount(0)
  expect((await release).status()).toBe(200)
  expect(await released(page)).toEqual([{ instance: INSTANCE, as: 'ada', keepalive: true }])
  await expect(sceneBox(page, 'class.Invoice')).toContainText('2')
  expect(seen.reads.slice(before).every((read) => read.as === undefined)).toBe(true)
})

test('viewed as an identity, the Finder lists what it may read, and says No access for the rest', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await dataTabButton(page, 'query').click()
  const finder = page.getByTestId('live-finder')
  const classes = page.getByTestId('finder-classes')
  const rows = page.getByTestId('finder-nodes')
  await expect(finder).toBeVisible({ timeout: 60_000 })

  await classes.getByText('Invoice', { exact: true }).click()
  await expect(rows).toContainText('INV-002')

  await viewAs(page, 'ada', 'ada')
  await expect(page.getByTestId('viewing-as')).toContainText('Viewing as Ada Lovelace')
  // another reader is another graph: the Finder starts over, as Ada
  await classes.getByText('Ticket', { exact: true }).click()
  await expect(rows).toContainText('Refund request')
  await expect(rows).not.toContainText('Printer jam')
  await expect(page.getByTestId('finder-count')).toHaveText('1 Node')
  await classes.getByText('Invoice', { exact: true }).click()
  await expect(rows.locator('[data-state-chip="No access"]')).toBeVisible()
  await expect(rows).not.toContainText('INV-')
  expect(asOf(seen, 'finder')).toContain('ada')
  await shot(page, 'view-as-finder')

  // as root again, the Invoices are there
  await page.getByTestId('viewing-as-clear').click()
  await classes.getByText('Invoice', { exact: true }).click()
  await expect(rows).toContainText('INV-002')
  await expect
    .poll(() => released(page))
    .toEqual([{ instance: INSTANCE, as: 'ada', keepalive: true }])
})

test('an identity that may read nothing sees No access, not an empty instance; View as is not kept', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'graph')
  await openSchema(page)
  await dataTabButton(page, 'query').click()
  const graph = page.getByTestId('live-graph')
  await expect(graph).toHaveAttribute('data-state', 'measured', { timeout: 60_000 })

  await viewAs(page, 'max', 'max')
  await expect(graph).toHaveAttribute('data-state', 'denied')
  await expect(graph.locator('[data-state-chip="No access"]')).toBeVisible()
  expect(asOf(seen, 'graph')).toContain('max')
  await shot(page, 'view-as-denied')

  // leaving the page lets go of the identity's session, sent to outlive the page, and the page
  // comes back as root
  await page.reload()
  await expect
    .poll(() => released(page))
    .toEqual([{ instance: INSTANCE, as: 'max', keepalive: true }])
  await expect(page.getByTestId('instance-selector')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('viewing-as')).toHaveCount(0)
  await dataTabButton(page, 'query').click()
  await expect(graph).toHaveAttribute('data-state', 'measured', { timeout: 60_000 })
})
