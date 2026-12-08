import type { InstanceInfo, InstancesState } from '@shared/contracts/project'

import { liveOnFixture } from './live-fixture'
import { clearRegistry, PAYMENTS, serveRegistry } from './registry'
import {
  dataTabButton,
  expect,
  FIXTURE_ID,
  openSchema,
  sceneBox,
  sceneCanvas,
  test,
  type Page,
} from './test'

/**
 * Views answers "what people see", in the last lens, after Rules: a map of each View's screens
 * and the links between them (its own spec, `view-map.spec.ts`). A View selected opens its page
 * in the Inspector: what it is, and in Live, Open. A View opens on the active instance its user
 * owns; when it cannot, Open is disabled and says why beside it. Build reads no instance: it has
 * no Open. The Data level does not read Views: its tabs stand beside the lenses, Access and
 * Scenarios reading a dataset in Build, Query and Access the instance in Live.
 *
 * The fixture declares one View, `overview` ("CRM overview."), its entrypoint, served by a Vite
 * frontend (`frontend/`) whose router declares its screens.
 */

const lensTab = (page: Page, lens: string) =>
  page.getByTestId('lens-switch').locator(`button[data-lens="${lens}"]`)

/** The screen the fixture's View opens on, drawn on the map. */
const home = (page: Page) => sceneBox(page, 'page.overview:/')
const viewPage = (page: Page, slug = 'overview') => page.locator(`[data-inspector-view="${slug}"]`)
const openAction = (page: Page) => viewPage(page).locator('[data-action="open-view"]')
const openBlocker = (page: Page) => viewPage(page).locator('[data-open-blocker]')

const instance = (input: Partial<InstanceInfo>): InstanceInfo => ({
  name: 'mine',
  url: 'https://mine.eu.astrale.ai/api',
  active: true,
  kind: 'bookmark',
  owned: true,
  ...input,
})

test('Views sits after Rules, the last of the four lenses, the data tabs past them; the address keeps either, a digit picks either', async ({
  page,
}) => {
  await openSchema(page)
  const switcher = page.getByTestId('lens-switch')
  await expect(switcher).toHaveAttribute('data-live', 'off')
  const tabs = switcher.locator('button[data-lens]')
  await expect(tabs).toHaveCount(4)
  expect(
    await tabs.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-lens'))),
  ).toEqual(['structure', 'behavior', 'rules', 'views'])
  // no lens is locked; the data tabs beside them read the Domain's datasets: Query, which reads
  // the instance, is not there while Live is off
  for (const tab of await tabs.all()) await expect(tab).toBeEnabled()
  await expect(switcher.locator('button[data-tab]')).toHaveText(['Access', 'Scenarios'])
  await expect(dataTabButton(page, 'access')).toBeEnabled()
  await expect(dataTabButton(page, 'scenarios')).toBeEnabled()

  const schema = page.getByTestId('schema-level')
  await lensTab(page, 'views').click()
  await expect(page).toHaveURL(/[?&]lens=views\b/)
  await expect(schema).toHaveAttribute('data-lens', 'views')
  await expect(home(page)).toBeVisible({ timeout: 60_000 })
  await page.reload()
  await expect(lensTab(page, 'views')).toHaveAttribute('aria-pressed', 'true')
  await expect(home(page)).toBeVisible({ timeout: 60_000 })
  await page.keyboard.press('1')
  await expect(schema).toHaveAttribute('data-lens', 'structure')
  await page.keyboard.press('4')
  await expect(schema).toHaveAttribute('data-lens', 'views')
  await page.goBack()
  await expect(schema).toHaveAttribute('data-lens', 'structure')
  await page.goForward()
  await expect(schema).toHaveAttribute('data-lens', 'views')

  // a data tab reads the dataset: the spec's first dataset read extracts it cold
  await switcher.locator('button[data-tab="scenarios"]').click()
  const level = page.getByTestId('data-level')
  await expect(level).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  await expect(level).toHaveAttribute('data-tab', 'scenarios')
  // one row of tabs: the Build ones read the code, none of them pressed at the Data level
  await expect(tabs).toHaveCount(4)
  await expect(switcher.locator('button[data-lens][aria-pressed="true"]')).toHaveCount(0)
  await expect(switcher.locator('button[data-tab]')).toHaveText(['Access', 'Scenarios'])
  await expect(dataTabButton(page, 'scenarios')).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/[?&]tab=scenarios\b/)
  await expect(page).not.toHaveURL(/[?&]lens=/)
  // the digits number the row: past the four lenses, the data tabs; Query's reads nothing in Build
  await page.keyboard.press('6')
  await expect(level).toHaveAttribute('data-tab', 'access')
  await expect(dataTabButton(page, 'access')).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/[?&]tab=access\b/)
  await page.keyboard.press('5')
  await expect(level).toHaveAttribute('data-tab', 'access')

  // an address naming Query lands on Access: Build reads no instance
  const query = new URL(page.url())
  query.searchParams.set('tab', 'query')
  await page.goto(`${query.pathname}${query.search}`)
  await expect(level).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  await expect(level).toHaveAttribute('data-tab', 'access')
  await expect(page).toHaveURL(/[?&]tab=access\b/)

  // an address naming a tab the Data level has not lands on the dataset without it, said once
  const pasted = new URL(page.url())
  pasted.searchParams.set('tab', 'views')
  await page.goto(`${pasted.pathname}${pasted.search}`)
  await expect(level).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  await expect(level).toHaveAttribute('data-tab', 'access')
  await expect(page).toHaveURL(/[?&]tab=access\b/)
  await expect(
    page.locator('[data-sonner-toast]').filter({
      hasText: 'The address names the tab “views”, which the Studio does not know.',
    }),
  ).toHaveCount(1)
  // a lens's digit reads the Schema again, through that lens
  await page.keyboard.press('4')
  await expect(schema).toHaveAttribute('data-lens', 'views')
})

test('a View selected opens its page: what it is; Build has no Open', async ({ page }) => {
  await openSchema(page)
  await lensTab(page, 'views').click()

  // its frame on the map is the way to its page
  await page.locator('[data-region-header="view.overview"] .scene-region-label').click()
  await expect(page).toHaveURL(/[?&]select=view\.overview\b/)
  await expect(viewPage(page)).toContainText('CRM overview.')
  // what serves it, and where it is mounted
  const facts = viewPage(page).locator('[data-inspector-view-facts]')
  await expect(facts).toContainText('single-page app')
  await expect(facts).toContainText('/overview')
  // opening it takes an instance, which only Live reads
  await expect(openAction(page)).toHaveCount(0)
})

test('in Live, Open says why it cannot open until an instance its user owns is active', async ({
  page,
  request,
}) => {
  let listed: InstancesState = { active: null, instances: [] }
  await liveOnFixture(page, request, 'graph')
  await page.route('**/api/instances', (route) => route.fulfill({ json: listed }))
  await page.goto(`/domain/${encodeURIComponent(FIXTURE_ID)}?lens=views&select=view.overview`)
  await expect(viewPage(page)).toContainText('CRM overview.', { timeout: 60_000 })

  // no active instance: its one action is disabled, and says why beside it
  await expect(openAction(page)).toBeDisabled({ timeout: 60_000 })
  await expect(openBlocker(page)).toHaveText('Choose an instance you own to open it.')
  await expect(openAction(page)).toHaveAttribute(
    'aria-describedby',
    (await openBlocker(page).getAttribute('id'))!,
  )

  // an active instance its user does not own
  listed = {
    active: 'team',
    instances: [instance({ name: 'team', owned: false, reason: 'Not owner' })],
  }
  await page.reload()
  await expect(openAction(page)).toBeDisabled({ timeout: 60_000 })
  await expect(openBlocker(page)).toHaveText(
    'You do not own team in Admin: Studio cannot open its Views.',
  )
  // one it owns
  listed = { active: 'mine', instances: [instance({})] }
  await page.reload()
  await expect(openAction(page)).toBeEnabled({ timeout: 60_000 })
  await expect(openBlocker(page)).toHaveCount(0)
})

test.describe('a Publication', () => {
  test.beforeEach(async ({ request }) =>
    serveRegistry(request, {
      [PAYMENTS]: {
        answer: 'index',
        publications: [
          {
            version: '1.2.0',
            stage: 'with-refunds',
            publishedAt: '2026-11-20T09:00:00.000Z',
            // its deployment serves one of its two Views
            release: { views: ['view.refunds'] },
          },
          { version: '1.1.0', stage: 'as-built', publishedAt: '2026-11-10T09:00:00.000Z' },
        ],
      },
    }),
  )
  test.afterEach(async ({ request }) => clearRegistry(request, [PAYMENTS]))

  test('reads its declared Views, and says which of them its release serves, and where', async ({
    page,
  }) => {
    await page.goto(`/publication/${PAYMENTS}/1.2.0?lens=views`)
    // its code is not published: each View is one card, and says so under its name
    const card = (slug: string) => sceneBox(page, `view.${slug}`)
    await expect(card('refunds')).toBeVisible({ timeout: 60_000 })
    await expect(card('disputes')).toBeVisible()
    await expect(card('refunds')).toContainText('A Publication doesn’t publish its Views’ code.')
    await card('refunds').click()
    await expect(page).toHaveURL(/[?&]select=view\.refunds\b/)

    // its page says where it is served: the host, the whole address on hover and to copy
    const served = viewPage(page, 'refunds').locator('[data-view-served]')
    await expect(served).toHaveAttribute('title', /^https:\/\/[^/]+\/ui\/refunds$/)
    await expect(served).not.toContainText('/ui/refunds')
    await expect(
      viewPage(page, 'refunds').getByRole('button', { name: /^Copy https:\/\/.+\/ui\/refunds$/ }),
    ).toBeVisible()
    // in Build it has no Open
    await expect(viewPage(page, 'refunds').getByRole('button', { name: 'Open' })).toHaveCount(0)
    // one its release does not serve is declared only, with no address
    await card('disputes').click()
    await expect(viewPage(page, 'disputes').locator('[data-inspector-view-facts]')).toContainText(
      'Declared only',
    )
    await expect(viewPage(page, 'disputes').getByRole('button', { name: /^Copy / })).toHaveCount(0)

    // a published Schema with no View says so
    await page.goto(`/publication/${PAYMENTS}/1.1.0?lens=views`)
    await expect(sceneCanvas(page).getByTestId('scene-empty')).toHaveText(
      'The published Schema declares no View.',
      { timeout: 60_000 },
    )
  })
})
