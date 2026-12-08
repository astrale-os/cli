import type { LiveCall } from '@shared/contracts/live'

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { liveOnFixture, type Seen } from './live-fixture'
import { dataTabButton, expect, openSchema, type Page, test } from './test'

/**
 * Access in Live, against a fixture instance (`./live-fixture.ts`): it reads the instance as the
 * identity View as names, never a dataset. Read and traverse are the instance's answers to that
 * identity; a call is its Method's Policy, each check decided by the instance as that identity, and
 * what only the Schema says is marked so. How the server reads as an identity is
 * `server/instances/live.test.ts`'s.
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

/** Who each read of `method` was made as, `root` for none. */
const asOf = (seen: Seen, method: LiveCall['method']) =>
  seen.reads.filter((read) => read.call.method === method).map((read) => read.as ?? 'root')

test('in Live, the Data level reads the instance: Query and Access, no Scenarios, no dataset', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await expect(dataTabButton(page, 'query')).toBeEnabled()
  await expect(dataTabButton(page, 'scenarios')).toHaveCount(0)
  await dataTabButton(page, 'access').click()

  // no identity yet: Access asks for one, and reads nothing of a dataset
  await expect(page.getByTestId('access-as-nobody')).toBeVisible()
  await expect(page.getByTestId('dataset-label')).toHaveCount(0)
  await expect(page.getByTestId('datasets-page')).toHaveCount(0)
  await expect(page.getByText('No Dataset referenced')).toHaveCount(0)
  await shot(page, 'live-access-nobody')

  // in Build, the Data level is the datasets' again: Query reads only in Live
  await page.getByTestId('live-button').click()
  await expect(dataTabButton(page, 'scenarios')).toBeEnabled()
  await expect(dataTabButton(page, 'query')).toBeDisabled()
})

test('as an identity, Access reads, traverses and calls as the instance answers it', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await dataTabButton(page, 'access').click()
  await page.getByTestId('access-identity').click()
  await page.getByTestId('view-as-search').fill('Ada')
  await page.locator('[data-identity="ada"]').click()

  const access = page.getByTestId('live-access')
  await expect(access).toHaveAttribute('data-viewer', 'ada')
  // of each Class, how many of its Nodes Ada reads beside how many there are
  const ticket = access.locator('[data-access-class$=":class.Ticket"]')
  const invoice = access.locator('[data-access-class$=":class.Invoice"]')
  await expect(ticket).toContainText('1/3')
  await expect(ticket.locator('[data-outcome]')).toHaveAttribute('data-outcome', 'partly')
  await expect(invoice).toContainText('0/2')
  await expect(invoice.locator('[data-outcome]')).toHaveAttribute('data-outcome', 'refused')

  // the Nodes the root lists, each as Ada reads it: one, and that one with a value withheld
  await ticket.click()
  const nodes = page.getByTestId('access-nodes')
  await expect(nodes.locator('[data-access-node="t1"]')).toHaveAttribute('data-outcome', 'refused')
  await expect(nodes.locator('[data-access-node="t2"]')).toHaveAttribute('data-outcome', 'partly')
  await expect(nodes.locator('[data-access-node="t3"]')).toHaveAttribute('data-outcome', 'refused')
  await nodes.locator('[data-access-node="t2"]').click()

  const node = page.getByTestId('access-node')
  await expect(node).toHaveAttribute('data-node', 't2')
  const values = node.getByTestId('access-values')
  await expect(values.locator('[data-property="title"]')).toContainText('Refund request')
  await expect(values.locator('[data-property="status"]')).toHaveAttribute('data-withheld', 'true')
  await expect(values.locator('[data-property="status"]')).not.toContainText('waiting')
  // along one relationship it reaches all the root does, along the other none
  const reach = node.getByTestId('access-reach').locator('li')
  await expect(reach).toHaveCount(2)
  await expect(reach.nth(0)).toHaveAttribute('data-outcome', 'allowed')
  await expect(reach.nth(1)).toHaveAttribute('data-outcome', 'refused')
  await expect(node).toContainText('No Methods')
  await shot(page, 'live-access-ticket')

  // an Invoice it cannot read: refused, and its Methods as their Policies decide
  await invoice.click()
  await nodes.locator('[data-access-node="i1"]').click()
  await expect(node).toHaveAttribute('data-node', 'i1')
  await expect(node.locator('[data-outcome="refused"]').first()).toBeVisible()
  const calls = node.getByTestId('access-calls')
  // checked by the instance, as Ada: refused
  await expect(calls.locator('[data-method="settle"]')).toHaveAttribute('data-outcome', 'refused')
  await expect(calls.locator('[data-method="settle"]')).toHaveAttribute('data-basis', 'kernel')
  // what the Schema alone settles: marked as read from it, not confirmed
  await expect(calls.locator('[data-method="search"]')).toHaveAttribute('data-outcome', 'allowed')
  await expect(calls.locator('[data-method="search"]')).toHaveAttribute('data-basis', 'schema')
  await expect(calls.locator('[data-method="remindOverdue"]')).toHaveAttribute(
    'data-outcome',
    'refused',
  )
  await shot(page, 'live-access-invoice')

  // every read of Ada's verdicts was made as Ada; the root only lists and counts beside it
  expect(new Set(asOf(seen, 'seen'))).toEqual(new Set(['ada']))
  expect(new Set(asOf(seen, 'can'))).toEqual(new Set(['ada']))
  expect(new Set(asOf(seen, 'reach'))).toEqual(new Set(['root', 'ada']))
  expect(new Set(asOf(seen, 'nodes'))).toEqual(new Set(['root']))
  expect(seen.reads.find((read) => read.call.method === 'can')?.call.input).toEqual({
    checks: [
      {
        policy: { origin: 'crm.studio-demo.astrale.ai', kind: 'policy', name: 'mayManageInvoice' },
        object: 'i1',
      },
    ],
  })
})
