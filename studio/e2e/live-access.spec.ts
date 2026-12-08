import type { LiveCall } from '@shared/contracts/live'

import { liveOnFixture, type Seen, VIEW_REFUSED } from './live-fixture'
import { dataTabButton, expect, openSchema, test } from './test'

/**
 * Access in Live, against a fixture instance (`./live-fixture.ts`): it reads the instance as the
 * identity View as names, its root until it names one, never a dataset. Read and traverse are the instance's answers to that
 * identity; a call is its Method's Policy, each check decided by the instance as that identity, and
 * what only the Schema says is marked so; the root calls every Method, as the Kernel admits it
 * before any Policy. The instance views only as an identity that signs in: one
 * that does not is marked in View as, and one it refuses is said so on Access, never shown as one
 * that reads nothing. How the server reads as an identity is `server/instances/live.test.ts`'s.
 */

const SIGNS_IN = 'The instance can view only as an identity that signs in, and this one doesn’t.'

/** Who each read of `method` was made as, `root` for none: every read, or those from `since` on. */
const asOf = (seen: Seen, method: LiveCall['method'], since = 0) =>
  seen.reads
    .slice(since)
    .filter((read) => read.call.method === method)
    .map((read) => read.as ?? 'root')

test('in Live, Access reads the instance as an identity: it reads, traverses and calls as the instance answers it', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await expect(dataTabButton(page, 'query')).toBeEnabled()
  await expect(dataTabButton(page, 'scenarios')).toHaveCount(0)
  await dataTabButton(page, 'access').click()

  // no one chosen yet: Access reads as the root, and nothing of a dataset
  const access = page.getByTestId('live-access')
  await expect(access).toHaveAttribute('data-viewer', 'root')
  await expect(access.locator('[data-access-class$=":class.Invoice"]')).toContainText('2/2')
  await expect(page.getByTestId('dataset-label')).toHaveCount(0)
  await expect(page.getByTestId('datasets-page')).toHaveCount(0)
  await expect(page.getByText('No Dataset referenced')).toHaveCount(0)

  await page.getByTestId('access-identity').click()
  await page.getByTestId('view-as-search').fill('Ada')
  // the reads from the pick on: the picker's own, the root's, are done once Ada is listed
  await expect(page.locator('[data-identity="ada"]')).toBeVisible()
  const since = seen.reads.length
  await page.locator('[data-identity="ada"]').click()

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

  // every read of Ada's verdicts was made as Ada; the root only lists and counts beside it
  expect(new Set(asOf(seen, 'seen', since))).toEqual(new Set(['ada']))
  expect(new Set(asOf(seen, 'can', since))).toEqual(new Set(['ada']))
  expect(new Set(asOf(seen, 'reach', since))).toEqual(new Set(['root', 'ada']))
  expect(new Set(asOf(seen, 'nodes', since))).toEqual(new Set(['root']))
  expect(seen.reads.find((read) => read.call.method === 'can')?.call.input).toEqual({
    checks: [
      {
        policy: { origin: 'crm.studio-demo.astrale.ai', kind: 'policy', name: 'mayManageInvoice' },
        object: 'i1',
      },
    ],
  })

  // in Build, the Data level is the datasets' again: Query reads only in Live
  await page.getByTestId('live-button').click()
  await expect(dataTabButton(page, 'scenarios')).toBeEnabled()
  await expect(dataTabButton(page, 'query')).toBeDisabled()
})

test('in Live, Access shows your own access until an identity is chosen, offers the relevant identities, and shows the one picked', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await dataTabButton(page, 'access').click()

  // as You, the root: every Ticket and Invoice it reads, never an empty page asking for someone
  const access = page.getByTestId('live-access')
  const identity = page.getByTestId('access-identity')
  await expect(access).toHaveAttribute('data-viewer', 'root')
  await expect(identity).toContainText('You')
  const ticket = access.locator('[data-access-class$=":class.Ticket"]')
  const invoice = access.locator('[data-access-class$=":class.Invoice"]')
  await expect(ticket).toContainText('3/3')
  await expect(ticket.locator('[data-outcome]')).toHaveAttribute('data-outcome', 'allowed')
  await expect(invoice).toContainText('2/2')
  expect(new Set(asOf(seen, 'seen'))).toEqual(new Set(['root']))

  // picking You again, already checked, keeps your access on screen
  await identity.click()
  const picker = page.getByTestId('view-as')
  await expect(picker.locator('[data-viewer="root"]')).toHaveAttribute('aria-checked', 'true')
  await picker.locator('[data-viewer="root"]').click()
  await expect(picker).toBeHidden()
  await expect(access).toHaveAttribute('data-viewer', 'root')
  await expect(ticket).toContainText('3/3')

  // before anything is typed: the relevant few, people, groups and the open Domain's own Roles;
  // never the platform's Roles nor its Functions, which typing finds or never offers
  await identity.click()
  const results = page.getByTestId('view-as-results')
  await expect(results.getByRole('group', { name: 'People' })).toBeVisible()
  await expect(results.locator('[data-identity]')).toHaveText([
    /Ada Lovelace/,
    /Grace Hopper/,
    /Max Planck/,
    /Support/,
    /Support agent/,
  ])
  await expect(results.getByRole('group', { name: 'Roles · CRM' })).toBeVisible()
  await expect(results.getByRole('group', { name: 'Roles · Kernel' })).toHaveCount(0)
  await expect(results.locator('[data-identity="send-invoice"]')).toHaveCount(0)

  // a group and a Role do not sign in: listed, said so, why on hover, and not chosen
  for (const id of ['support', 'agent']) {
    const row = results.locator(`[data-identity="${id}"]`)
    await expect(row).toHaveAttribute('aria-disabled', 'true')
    await expect(row).toContainText('Can’t view as')
    await expect(row).toHaveAttribute('title', SIGNS_IN)
  }
  await expect(results.locator('[data-identity="ada"]')).not.toHaveAttribute('aria-disabled')
  await expect(results.locator('[data-identity="ada"] [data-unable]')).toHaveCount(0)

  await page.getByTestId('view-as-search').fill('re')
  await expect(results.locator('[data-identity="reader"]')).toHaveAttribute('aria-disabled', 'true')
  await page.getByTestId('view-as-search').fill('send')
  await expect(page.getByTestId('view-as-empty')).toBeVisible()
  await page.getByTestId('view-as-search').fill('')

  // a group's members are still found through it: Grace, of Support, picked there
  await results.locator('[data-identity="support"] [title="Members"]').click()
  await expect(results.locator('[data-identity]')).toHaveText([/Grace Hopper/])
  await results.locator('[data-identity="grace"]').click()
  await expect(picker).toBeHidden()
  await expect(access).toHaveAttribute('data-viewer', 'grace')
  await expect(identity).toContainText('Grace Hopper')
  await expect(ticket).toContainText('3/3')
  await expect(ticket.locator('[data-outcome]')).toHaveAttribute('data-outcome', 'allowed')
  await expect(invoice).toContainText('0/2')
  await expect(invoice.locator('[data-outcome]')).toHaveAttribute('data-outcome', 'refused')
  await ticket.click()
  await page.getByTestId('access-nodes').locator('[data-access-node="t1"]').click()
  await expect(page.getByTestId('access-node')).toHaveAttribute('data-node', 't1')
  await expect(page.getByTestId('access-values').locator('[data-property="status"]')).toContainText(
    'open',
  )
  expect(asOf(seen, 'seen')).toContain('grace')
  expect(asOf(seen, 'count')).toContain('grace')

  // and back to You: the root's access again, and every Method its own to call, as the Kernel
  // admits its root before any Policy, so the instance is asked nothing of it
  await identity.click()
  await picker.locator('[data-viewer="root"]').click()
  await expect(access).toHaveAttribute('data-viewer', 'root')
  await expect(invoice).toContainText('2/2')
  await invoice.click()
  await page.getByTestId('access-nodes').locator('[data-access-node="i1"]').click()
  await expect(page.getByTestId('access-node')).toHaveAttribute('data-node', 'i1')
  const calls = page.getByTestId('access-calls')
  for (const method of ['settle', 'search', 'remindOverdue'])
    await expect(calls.locator(`[data-method="${method}"]`)).toHaveAttribute(
      'data-outcome',
      'allowed',
    )
  await expect(calls.locator('[data-method="settle"]')).toHaveAttribute('data-basis', 'kernel')
  await expect(calls.locator('[data-method="settle"]')).toContainText(
    'The root may call every Method',
  )
  expect(asOf(seen, 'can')).not.toContain('root')
})

test('in Live, an identity the instance refuses to be viewed as is said so on Access, and why, never as one that reads nothing', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'finder', { viewRefused: true })
  await openSchema(page)
  await dataTabButton(page, 'access').click()
  const access = page.getByTestId('live-access')
  await expect(access.locator('[data-access-class$=":class.Invoice"]')).toContainText('2/2')

  await page.getByTestId('access-identity').click()
  await page.getByTestId('view-as-search').fill('Ada')
  await page.locator('[data-identity="ada"]').click()

  // one short label, the instance's reason on hover; no count, Node or failure as if it read nothing
  await expect(access).toHaveAttribute('data-viewer', 'ada')
  const refused = page.getByTestId('access-refused')
  await expect(refused).toHaveText('Can’t view as Ada Lovelace')
  await expect(access.locator('[data-access-class]')).toHaveCount(0)
  await expect(page.getByTestId('access-failed')).toHaveCount(0)
  await refused.hover()
  await expect(page.getByRole('tooltip')).toContainText(VIEW_REFUSED)

  // You again: the root's access
  await page.getByTestId('access-identity').click()
  await page.getByTestId('view-as').locator('[data-viewer="root"]').click()
  await expect(access.locator('[data-access-class$=":class.Invoice"]')).toContainText('2/2')
  await expect(refused).toHaveCount(0)
})
