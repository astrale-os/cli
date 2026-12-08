import type { InstanceInfo, InstancesState } from '@shared/contracts/project'

import { clearRegistry, PAYMENTS, serveRegistry } from './registry'
import { dataTabButton, expect, indexRail, openSchema, test, type Page } from './test'

/**
 * Views answers "what people see", in the last lens, after Rules: a page, not a canvas, of the
 * View shown — its name, what it is, Open, and its screens. A Domain of several Views picks one
 * from a row above it. A View opens on the active instance its user owns; when it cannot, its one
 * action is disabled and says why beside it. The Data level does not read Views: its tabs, Query,
 * Access and Scenarios, stand beside the lenses, and read a dataset in Build and the instance in Live.
 *
 * The fixture declares one View, `overview` ("CRM overview."), its entrypoint, served by a Vite
 * frontend of one screen (`frontend/`) that lists the companies and releases a payout of Payments,
 * the Domain the fixture depends on.
 */

const lensTab = (page: Page, lens: string) =>
  page.getByTestId('lens-switch').locator(`button[data-lens="${lens}"]`)

const viewPage = (page: Page) => page.locator('[data-views-page="overview"]')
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

/** The instances the Studio reads, as the CLI would list them. */
async function instancesAre(page: Page, state: InstancesState) {
  await page.route('**/api/instances', (route) => route.fulfill({ json: state }))
}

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
  // no lens is locked; of the data tabs beside them, only Query, which reads the instance, is
  // closed while Live is off
  for (const tab of await tabs.all()) await expect(tab).toBeEnabled()
  await expect(switcher.locator('button[data-tab]')).toHaveCount(3)
  await expect(dataTabButton(page, 'query')).toBeDisabled()
  await expect(dataTabButton(page, 'access')).toBeEnabled()
  await expect(dataTabButton(page, 'scenarios')).toBeEnabled()

  const schema = page.getByTestId('schema-level')
  await lensTab(page, 'views').click()
  await expect(page).toHaveURL(/[?&]lens=views\b/)
  await expect(schema).toHaveAttribute('data-lens', 'views')
  await expect(viewPage(page)).toBeVisible({ timeout: 60_000 })
  await page.reload()
  await expect(lensTab(page, 'views')).toHaveAttribute('aria-pressed', 'true')
  await expect(viewPage(page)).toBeVisible({ timeout: 60_000 })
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
  await expect(switcher.locator('button[data-tab]')).toHaveText(['Query', 'Access', 'Scenarios'])
  await expect(dataTabButton(page, 'scenarios')).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/[?&]tab=scenarios\b/)
  await expect(page).not.toHaveURL(/[?&]lens=/)
  // the digits number the row: past the four lenses, the data tabs
  await page.keyboard.press('6')
  await expect(level).toHaveAttribute('data-tab', 'access')
  await expect(dataTabButton(page, 'access')).toHaveAttribute('aria-pressed', 'true')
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

test('a View is a page: what it is, what it uses by Domain, and why it cannot open until an instance its user owns is active', async ({
  page,
}) => {
  await instancesAre(page, { active: null, instances: [] })
  await openSchema(page)
  await lensTab(page, 'views').click()

  await expect(viewPage(page)).toBeVisible({ timeout: 60_000 })
  // a page of its own: no Index beside it, and one View needs no row to pick it
  await expect(indexRail(page)).toHaveCount(0)
  await expect(viewPage(page).locator('[data-view-pill]')).toHaveCount(0)
  const header = viewPage(page).locator('[data-view-header="overview"]')
  await expect(header.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(header).toContainText('CRM overview.')
  // what serves it, and where it is mounted
  await expect(header.locator('[data-view-facts]')).toContainText('Vite app')
  await expect(header.locator('[data-view-facts]')).toContainText('/overview')
  // its one screen counts what it shows, runs and calls, and names the other Domain it calls
  const screen = viewPage(page).locator('[data-screen-card="/"]')
  await expect(viewPage(page).locator('[data-screen-card]')).toHaveCount(1)
  for (const kind of ['read', 'query', 'call'])
    await expect(screen.locator(`[data-screen-count="${kind}"]`)).toHaveText('1')
  await expect(screen.locator('[data-domain-chip="Payments"]')).toBeVisible()
  // opened, what it uses reads by Domain: this one's first, then Payments', apart
  await screen.click()
  const groups = viewPage(page).locator('[data-screen="/"] [data-use-group]')
  await expect(groups).toHaveCount(2)
  await expect(groups.first()).toContainText('company · all')
  await expect(
    viewPage(page).locator('[data-use-group="payments.studio-demo.astrale.ai"]'),
  ).toContainText('Payout · release')
  // no active instance: its one action is disabled, and says why beside it
  await expect(openAction(page)).toBeDisabled()
  await expect(openBlocker(page)).toHaveText('Choose an instance you own to open it.')
  await expect(openAction(page)).toHaveAttribute(
    'aria-describedby',
    (await openBlocker(page).getAttribute('id'))!,
  )

  // an active instance its user does not own
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await instancesAre(page, {
    active: 'team',
    instances: [instance({ name: 'team', owned: false, reason: 'Not owner' })],
  })
  await page.reload()
  await expect(openAction(page)).toBeDisabled({ timeout: 60_000 })
  await expect(openBlocker(page)).toHaveText(
    'You do not own team in Admin: Studio cannot open its Views.',
  )
  // one it owns
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await instancesAre(page, { active: 'mine', instances: [instance({})] })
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
    const viewPage = (slug: string) => page.locator(`[data-views-page="${slug}"]`)
    const pill = (slug: string) => page.locator(`[data-view-pill="${slug}"]`)
    await expect(pill('refunds')).toBeVisible({ timeout: 60_000 })
    await expect(pill('disputes')).toBeVisible()
    await pill('refunds').click()
    await expect(pill('refunds')).toHaveAttribute('aria-selected', 'true')

    // its page says where it is served: the host, the whole address on hover and to copy
    const served = viewPage('refunds').locator('[data-view-served]')
    await expect(served).toHaveAttribute('title', /^https:\/\/[^/]+\/ui\/refunds$/)
    await expect(served).not.toContainText('/ui/refunds')
    await expect(
      viewPage('refunds').getByRole('button', { name: /^Copy https:\/\/.+\/ui\/refunds$/ }),
    ).toBeVisible()
    // it cannot open here, and says why only when asked
    const open = viewPage('refunds').locator('[data-open-blocked]')
    await expect(open.getByRole('button', { name: 'Open' })).toBeDisabled()
    await open.hover()
    await expect(page.getByRole('tooltip')).toHaveText('A Publication’s Views can’t open here.')
    // what a Publication does not publish, it says in place of the screens
    await expect(viewPage('refunds').locator('[data-screens="none"]')).toContainText(
      'A Publication doesn’t publish its Views’ code.',
    )
    await pill('disputes').click()
    await expect(viewPage('disputes').locator('[data-view-served="none"]')).toHaveText(
      'Not in its release',
    )
    await expect(viewPage('disputes').getByRole('button', { name: /^Copy / })).toHaveCount(0)

    // a published Schema with no View says so
    await page.goto(`/publication/${PAYMENTS}/1.1.0?lens=views`)
    await expect(page.locator('[data-views-page="empty"]')).toContainText(
      'The published Schema declares no View.',
      { timeout: 60_000 },
    )
  })
})
