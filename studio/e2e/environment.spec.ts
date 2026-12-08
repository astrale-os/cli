import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { liveOnFixture } from './live-fixture'
import {
  expect,
  FIXTURE_ID,
  indexRow,
  inspector,
  lensButton,
  openSchema,
  PEER_ID,
  sceneBox,
  test,
  type Page,
} from './test'

/**
 * The environment a Domain's Runtime declares: the secrets and variables each deployment binds,
 * by name, never a value. The fixture's Runtime declares four (`runtime.ts`): two its Ledger's
 * Provider needs (`providers/acme-ledger.ts`) and two its own code does. Its `development` sets
 * what it requires (`.env.development` and its vars); its `production` sets none of it. The peer
 * Domain declares none.
 *
 * With `STUDIO_E2E_SHOTS` set to a folder, each state is saved there, in the light and the dark.
 */

const SHOTS = process.env.STUDIO_E2E_SHOTS
const THEMES = ['light', 'dark'] as const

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

const environment = (page: Page) =>
  page.locator('[data-project-page="domain"] [data-project-section="environment"]')

async function openDomainPage(page: Page, id: string) {
  await page.getByTestId('level-project').click()
  await expect(page.getByTestId('project-level')).toBeVisible()
  await sceneBox(page, `domain:${id}`).click()
}

test('an Integration counts the keys its Provider needs; its page opens their names', async ({
  page,
}) => {
  await openSchema(page)
  await lensButton(page, 'behavior').click()

  const keys = sceneBox(page, 'integration.ledger').locator('[data-badge="2 keys"]')
  await expect(keys).toHaveAttribute('data-badge-glyph', 'environment')
  await expect(keys).toHaveAttribute(
    'title',
    'ACME_LEDGER_TOKEN · secret, required\nACME_LEDGER_URL · variable, default https://ledger.acme.example',
  )

  await indexRow(page, 'integration.ledger').click()
  const provider = inspector(page).locator('[data-integration-provider="Acme Ledger"]')
  const needs = provider.locator('[data-environment-needs="2 keys"]')
  // a count at rest; the names on intent
  await expect(needs).toBeVisible()
  await expect(provider).not.toContainText('ACME_LEDGER_TOKEN')
  await needs.getByRole('button').click()
  await expect(needs.locator('[data-environment-name="ACME_LEDGER_TOKEN"]')).toContainText(
    'required',
  )
  await expect(needs.locator('[data-environment-name="ACME_LEDGER_URL"]')).toContainText(
    'default https://ledger.acme.example',
  )
  await expect(needs.getByRole('img', { name: 'secret' })).toHaveCount(1)
  await expect(needs.getByRole('img', { name: 'variable' })).toHaveCount(1)
  await shot(page, 'environment-integration')
})

test('a Domain’s page says its own keys and how each Environment stands, never a value', async ({
  page,
}) => {
  await openSchema(page)
  await openDomainPage(page, FIXTURE_ID)
  const section = environment(page)
  await expect(section).toHaveAttribute('data-environment-status', 'declared')
  await expect(section.locator('h3')).toContainText('Environment4')
  await expect(section.locator('[data-environment-needs]')).toHaveText([/2 keys$/, /2 keys$/])

  const development = section.locator('[data-environment="development"]')
  const production = section.locator('[data-environment="production"]')
  await expect(development).toHaveAttribute('data-environment-summary', 'all set')
  await expect(production).toHaveAttribute('data-environment-summary', '2 missing')
  await shot(page, 'environment-domain')

  // each name's state on intent, a refusal in the words of the SDK's deploy check
  await production.getByRole('button').click()
  const state = (name: string) =>
    production.locator(`[data-environment-name="${name}"] [data-environment-state]`)
  await expect(state('ACME_LEDGER_TOKEN')).toHaveAttribute(
    'data-environment-state',
    'secret-missing',
  )
  await expect(state('SUPPORT_EMAIL')).toHaveAttribute('data-environment-state', 'variable-unset')
  await expect(state('ACME_LEDGER_URL')).toHaveText('default https://ledger.acme.example')
  await expect(state('AUDIT_SIGNING_KEY')).toHaveText('not set')
  await expect(production.locator('[data-environment-name="ACME_LEDGER_TOKEN"]')).toHaveAttribute(
    'title',
    /required but missing from \.env\.production/,
  )
  await development.getByRole('button').click()
  await expect(
    development.locator('[data-environment-name="ACME_LEDGER_TOKEN"] [data-environment-state]'),
  ).toHaveText('set')
  // the secrets file is read for its names alone
  await expect(page.locator('body')).not.toContainText('studio-e2e-not-a-secret')
  await shot(page, 'environment-domain-open')

  // a Runtime that declares none says so, quietly, and never looks complete
  await openDomainPage(page, PEER_ID)
  await expect(environment(page)).toHaveAttribute('data-environment-status', 'undeclared')
  await expect(environment(page).locator('[data-environment-needs]')).toHaveText('not declared')
  await expect(environment(page).locator('[data-environment]')).toHaveCount(0)
  await expect(environment(page)).not.toContainText('all set')
  await shot(page, 'environment-undeclared')
})

test('in Live, a Domain’s page says what its deployment declares', async ({ page, request }) => {
  await liveOnFixture(page, request, 'graph')
  await openSchema(page)
  await openDomainPage(page, FIXTURE_ID)
  await expect(page.locator('[data-project-page="domain"]')).toHaveAttribute(
    'data-installed',
    'yes',
    { timeout: 60_000 },
  )
  const section = environment(page)
  await expect(section).toHaveAttribute('data-environment-status', 'declared', { timeout: 60_000 })
  await expect(section.locator('[data-environment-needs]')).toHaveText([/2 keys$/, /2 keys$/])
  // what an Environment sets is Build's to read: a deployment records no value
  await expect(section.locator('[data-environment]')).toHaveCount(0)
})

test('in Live, a Domain’s page says when its instance can’t be read, and reads it again', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'graph')
  let failing = true
  await page.route('**/api/instances/domains?*', (route) =>
    failing
      ? route.fulfill({
          json: { ok: false, domains: [], error: 'Astrale CLI timed out after 30000ms' },
        })
      : route.fallback(),
  )
  await openSchema(page)
  await openDomainPage(page, FIXTURE_ID)
  const domain = page.locator('[data-project-page="domain"]')
  // never a blank page: what it runs there is unknown, and why
  await expect(domain).toHaveAttribute('data-installed', 'unknown')
  await expect(domain).toContainText('unknown on fixture')
  await expect(domain.locator('[data-instance-failed]')).toContainText(
    'Astrale CLI timed out after 30000ms',
  )
  await shot(page, 'environment-live-unread')

  failing = false
  await domain.getByRole('button', { name: 'Read again' }).click()
  await expect(domain).toHaveAttribute('data-installed', 'yes', { timeout: 60_000 })
  await expect(environment(page)).toHaveAttribute('data-environment-status', 'declared', {
    timeout: 60_000,
  })
})
