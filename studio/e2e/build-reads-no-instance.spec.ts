import { liveOnFixture } from './live-fixture'
import { dataTabButton, expect, FIXTURE_ID, openSchema, sceneBox, test } from './test'

/**
 * Build reads the Project alone: its sources, its Drafts, and the registry's latest release. No
 * instance is listed, chosen, read or named, not even the one the Project remembers Live on. Live
 * reads it again as soon as it is turned on.
 */

/** Every way the page reaches an instance through its Studio. */
const readsInstance = (url: URL): boolean =>
  url.pathname.startsWith('/api/instances') ||
  url.pathname.startsWith('/api/live/') ||
  /\/views\/[^/]+\/(runtime|session)$/.test(url.pathname) ||
  url.searchParams.has('live')

/** Past the 5 s a deferred read waits for the canvas (`useSchemaSettled`). */
const DEFERRED_MS = 6_000

test('Build asks nothing of any instance, even the one the Project remembers Live on', async ({
  page,
  request,
}) => {
  test.slow()
  const asked: string[] = []
  page.on('request', (sent) => {
    const url = new URL(sent.url())
    if (readsInstance(url)) asked.push(`${sent.method()} ${url.pathname}${url.search}`)
  })
  await liveOnFixture(page, request, 'graph')
  await openSchema(page)
  // Live reads the instance: what the page is watched for is seen
  await expect.poll(() => asked.length).toBeGreaterThan(0)

  // Build, with the instance still remembered
  const live = page.getByTestId('live-button')
  await live.click()
  await expect(live).toHaveAttribute('data-live', 'off')
  await page.reload()
  asked.length = 0
  await expect(sceneBox(page, 'class.Invoice')).toBeVisible({ timeout: 60_000 })
  // the bar names no instance, nor what one runs
  await expect(page.getByTestId('instance-selector')).toHaveCount(0)
  await expect(page.getByTitle(/installed on/)).toHaveCount(0)
  await live.hover()
  await expect(page.getByRole('tooltip')).toHaveText(/^Live\s*L$/)

  // a View's page: no Open, no instance to open it on
  await page.goto(`/domain/${encodeURIComponent(FIXTURE_ID)}?lens=views&select=view.overview`)
  const view = page.locator('[data-inspector-view="overview"]')
  await expect(view).toContainText('CRM overview.', { timeout: 60_000 })
  await expect(view.locator('[data-action="open-view"]')).toHaveCount(0)
  await expect(view.getByRole('button', { name: /instance/ })).toHaveCount(0)

  // the Data level reads a dataset, as one of its own identities; Query, the instance's, is not there
  await expect(dataTabButton(page, 'query')).toHaveCount(0)
  await dataTabButton(page, 'access').click()
  const level = page.getByTestId('data-level')
  await expect(level).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  const identity = page.getByTestId('data-identity-trigger')
  await identity.click()
  await page.locator('[data-identity="ann"]').click()
  await expect(identity).toHaveText('ann')
  await dataTabButton(page, 'scenarios').click()
  await expect(level).toHaveAttribute('data-tab', 'scenarios')
  // the dataset's Scenarios, judged on the dataset: kept or none yet
  await expect(page.locator('[data-scenario-empty], [data-scenario-row]').first()).toBeVisible({
    timeout: 60_000,
  })

  // the Project's map: its Domains as built, none as installed
  await page.getByTestId('level-project').click()
  const card = sceneBox(page, `domain:${FIXTURE_ID}`)
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-badge="installed"]')).toHaveCount(0)
  await page.waitForTimeout(DEFERRED_MS)
  expect(asked).toEqual([])

  // Live, on the instance remembered, reads it again
  await live.click()
  await expect(live).toHaveAttribute('data-live', 'on')
  await expect.poll(() => asked.length).toBeGreaterThan(0)
})
