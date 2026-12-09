import type { LiveCall } from '@shared/contracts/live'

import { liveOnFixture, type Seen, VIEW_REFUSED } from './live-fixture'
import { dataTabButton, expect, openSchema, sceneBox, sceneCanvas, test } from './test'

/**
 * Access in Live, against a fixture instance (`./live-fixture.ts`): one graph, Who → Through →
 * Way in → Data and Calls, turned around whatever is picked on it — someone, a Class or a call, a
 * Policy. Each answer is the instance's own where it gives one (read as the identity), the engine's
 * on what the root reads where it does not, a condition (`if …`) where the rule leaves one, and
 * `can’t tell yet` where only a Kernel primitive not published yet would tell, never a guess.
 * How the server reads as an identity is `server/instances/live.test.ts`'s.
 */

const ORIGIN = 'crm.studio-demo.astrale.ai'
const TICKET = `data.${ORIGIN}:class.Ticket`
const APPLY = 'call.function.applyPayment'
const HAS_ROLE = `gate.policy.${ORIGIN}:policy.hasRole`
const READ_TICKET = `gate.policy.${ORIGIN}:policy.mayReadTicket`
const SETTLE = `gate.policy.${ORIGIN}:policy.maySettleWith`
const SIGNS_IN = 'The instance can view only as an identity that signs in, and this one doesn’t.'

/** Who each read of `method` was made as, `root` for none: every read, or those from `since` on. */
const asOf = (seen: Seen, method: LiveCall['method'], since = 0) =>
  seen.reads
    .slice(since)
    .filter((read) => read.call.method === method)
    .map((read) => read.as ?? 'root')

test('in Live, Access draws who reaches what and by which way, turned around a Class, a person or a Policy picked on it', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await expect(dataTabButton(page, 'query')).toBeEnabled()
  await expect(dataTabButton(page, 'scenarios')).toHaveCount(0)
  await dataTabButton(page, 'access').click()

  // at first, your own access: the root, through its own gate, to everything; no dataset read
  const access = page.getByTestId('live-access')
  const inspector = page.locator('[data-access-pivot]')
  await expect(access).toHaveAttribute('data-viewer', 'root')
  await expect(access).toHaveAttribute('data-pivot', 'who:root')
  await expect(access).toHaveAttribute('data-state', 'ready')
  await expect(page.getByTestId('dataset-label')).toHaveCount(0)
  await expect(page.getByText('No Dataset referenced')).toHaveCount(0)
  await expect(inspector.locator('[data-access-title]')).toHaveText('You')
  await expect(
    inspector.locator(`[data-access-row="${TICKET}"] [data-op="delete"]`),
  ).toHaveAttribute('data-verdict', 'allowed')
  await expect(inspector.locator(`[data-access-row="${APPLY}"] [data-op="call"]`)).toHaveAttribute(
    'data-verdict',
    'allowed',
  )
  await expect(sceneBox(page, 'gate.root')).toBeVisible()

  // around a Class: its ways in, each operation's gates with what they bind, and who passes them
  await sceneBox(page, TICKET).click()
  await expect(access).toHaveAttribute('data-pivot', `thing:${TICKET}`)
  await expect(page.getByTestId('access-crumb')).toHaveText('Ticket')
  const update = inspector.locator('[data-access-site="update"]')
  await expect(update.locator(`[data-access-gate="${HAS_ROLE}"]`)).toBeVisible()
  await expect(update.locator('[data-access-binding="object"]')).toContainText('agent')
  await expect(inspector.locator('[data-access-site="create"]')).toContainText('No one')

  // Ada reads a Ticket if she raised it, as the instance answers her: one of three
  const ada = inspector.locator('[data-access-who="ada"]')
  await expect(ada.locator('[data-op="read"]')).toHaveAttribute('data-verdict', 'if')
  await expect(ada.locator('[data-op="read"]')).toHaveText('reads 1/3')
  await expect(ada.locator('[data-access-condition="read"]')).toContainText(
    'if the Ticket is raised by them',
  )
  await expect(ada.locator('[data-op="update"]')).toHaveAttribute('data-verdict', 'refused')
  // the condition is written on the step that reads it: the Policy's into the Ticket
  await expect(
    sceneCanvas(page).locator(`.scene-label[data-line="step.${READ_TICKET}>${TICKET}"]`),
  ).toContainText('read and traverse if the Ticket is raised by them')

  // Support, a group, can't be viewed as: what the root reads of it settles one Role, not the
  // other, and that one is said not known yet, why on hover, never as a refusal
  const support = inspector.locator('[data-access-who="support"]')
  await expect(support.locator('[data-op="update"]')).toHaveAttribute('data-verdict', 'allowed')
  await expect(support.locator('[data-op="update"]')).toHaveAttribute('data-basis', 'engine')
  const unknown = support.locator('[data-op="delete"]')
  await expect(unknown).toHaveAttribute('data-verdict', 'unknown')
  await expect(unknown).toHaveText('delete: can’t tell yet')
  await unknown.hover()
  await expect(page.getByRole('tooltip')).toContainText('can’t be viewed as this identity')
  // and everyone not asked is not known either: listing them needs the instance's "who can"
  const others = inspector.locator('[data-access-who="others"] [data-verdict="unknown"]')
  await expect(others).toHaveAttribute('data-missing', 'whoCan')
  await expect(sceneBox(page, 'who.others')).toBeVisible()

  // around Grace, picked on the list: she updates a Ticket as Support, which acts as the Support
  // agent Role, the way lit
  await inspector.locator('[data-access-who="grace"]').click()
  await expect(access).toHaveAttribute('data-pivot', 'who:grace')
  await expect(inspector.locator('[data-access-member="support"]')).toContainText(
    'Grace Hopper acts as Support',
  )
  await expect(inspector.locator('[data-access-member="agent"]')).toContainText(
    'Support acts as Support agent',
  )
  await expect(
    inspector.locator(`[data-access-row="${TICKET}"] [data-op="update"]`),
  ).toHaveAttribute('data-verdict', 'allowed')
  await expect(sceneBox(page, 'via.support')).toBeVisible()
  await expect(sceneBox(page, 'via.agent')).toBeVisible()
  await expect(
    sceneCanvas(page).locator(`.scene-label[data-line="step.via.agent>${HAS_ROLE}"]`),
  ).toHaveText('matches')
  // what no one but the root passes says nothing of her: no "No one" gate drawn around her
  await expect(sceneBox(page, 'gate.closed')).toHaveCount(0)

  // around the Policy: whom it admits, and to what
  await sceneBox(page, HAS_ROLE).click()
  await expect(access).toHaveAttribute('data-pivot', `gate:${HAS_ROLE}`)
  await expect(inspector.locator('[data-access-slot="object"]')).toContainText('Role')
  await expect(
    inspector.locator(`[data-access-section="guards"] [data-access-row="${TICKET}"]`),
  ).toBeVisible()
  const admits = inspector.locator('[data-access-section="admits"]')
  await expect(admits.locator('[data-access-who="grace"] [data-verdict]')).toHaveText('matches')
  await expect(admits.locator('[data-access-who="ada"] [data-verdict]')).toHaveText('not matched')
  await expect(admits.locator('[data-access-who="others"] [data-verdict]')).toHaveAttribute(
    'data-missing',
    'policyFilter',
  )

  // back, a step at a time, to where it started
  await page.getByTestId('access-back').click()
  await expect(access).toHaveAttribute('data-pivot', 'who:grace')
  await page.getByTestId('access-back').click()
  await expect(access).toHaveAttribute('data-pivot', `thing:${TICKET}`)
  await page.getByTestId('access-back').click()
  await expect(access).toHaveAttribute('data-pivot', 'who:root')
  await expect(page.getByTestId('access-back')).toHaveCount(0)

  // in Build, the Data level is the datasets' again: Query, the instance's, is not there
  await page.getByTestId('live-button').click()
  await expect(dataTabButton(page, 'scenarios')).toBeEnabled()
  await expect(dataTabButton(page, 'query')).toHaveCount(0)
})

test('in Live, a Policy of two named inputs reads them together, leaves its condition on a call, and shows its code', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await dataTabButton(page, 'access').click()
  const access = page.getByTestId('live-access')
  const inspector = page.locator('[data-access-pivot]')
  await expect(access).toHaveAttribute('data-state', 'ready')

  // the function, from the list: its one way in binds both inputs of the Policy
  await inspector.locator(`[data-access-row="${APPLY}"]`).click()
  await expect(access).toHaveAttribute('data-pivot', `thing:${APPLY}`)
  const call = inspector.locator('[data-access-site="call"]')
  await expect(call.locator(`[data-access-gate="${SETTLE}"]`)).toBeVisible()
  await expect(call.locator('[data-access-binding]')).toHaveCount(2)
  await expect(call.locator('[data-access-binding="invoice"]')).toBeVisible()
  await expect(call.locator('[data-access-binding="payment"]')).toBeVisible()

  // Ada may call it if what she passes holds: the condition reads both inputs and her
  const ada = inspector.locator('[data-access-who="ada"]')
  await expect(ada.locator('[data-op="call"]')).toHaveAttribute('data-verdict', 'if')
  const condition = ada.locator('[data-access-condition="call"]')
  await expect(condition).toContainText('settled by the payment')
  await expect(condition).toContainText('billed to them')
  // what the call is given is not known before it is made: the engine leaves the condition, and
  // the instance is not asked a check it could only refuse
  await expect(ada.locator('[data-op="call"]')).toHaveAttribute('data-basis', 'engine')
  expect(
    seen.reads.some(
      (read) =>
        read.call.method === 'can' && JSON.stringify(read.call.input).includes('maySettleWith'),
    ),
  ).toBe(false)

  // the Policy itself: its named inputs, what it guards, whom it admits on what condition
  await call.locator(`[data-access-gate="${SETTLE}"] button`).first().click()
  await expect(access).toHaveAttribute('data-pivot', `gate:${SETTLE}`)
  await expect(inspector.locator('[data-access-slot]')).toHaveCount(2)
  await expect(inspector.locator('[data-access-slot="invoice"]')).toContainText('Invoice')
  await expect(inspector.locator('[data-access-slot="payment"]')).toContainText('Payment')
  await expect(sceneBox(page, SETTLE).getByText('invoice', { exact: true })).toBeVisible()
  await expect(sceneBox(page, SETTLE).getByText('payment', { exact: true })).toBeVisible()
  await expect(
    inspector.locator(`[data-access-section="guards"] [data-access-row="${APPLY}"]`),
  ).toBeVisible()
  await expect(
    inspector.locator('[data-access-section="admits"] [data-access-who="ada"] [data-verdict]'),
  ).toHaveText('matches if')

  // its code, as the Domain writes it
  await inspector.locator('[data-access-code]').click()
  const code = page.locator(`[data-access-code-dialog="${ORIGIN}:policy.maySettleWith"]`)
  await expect(code).toBeVisible()
  await expect(code).toContainText('export const maySettleWith = policy({')
  await expect(code).toContainText('input: { invoice: Invoice, payment: Payment }')
  await expect(code).toContainText(
    'edge({ source: input.invoice, class: () => SettledBy, target: input.payment })',
  )
  await page.keyboard.press('Escape')
  await expect(code).toHaveCount(0)
})

test('in Live, Access shows the identity View as picks, reads as it, and offers the relevant identities', async ({
  page,
  request,
}) => {
  const seen = await liveOnFixture(page, request, 'finder')
  await openSchema(page)
  await dataTabButton(page, 'access').click()
  const access = page.getByTestId('live-access')
  const identity = page.getByTestId('access-identity')
  const inspector = page.locator('[data-access-pivot]')
  await expect(access).toHaveAttribute('data-viewer', 'root')
  await expect(identity).toContainText('You')

  // picking You again, already checked, keeps your access on screen
  await identity.click()
  const picker = page.getByTestId('view-as')
  await expect(picker.locator('[data-viewer="root"]')).toHaveAttribute('aria-checked', 'true')
  await picker.locator('[data-viewer="root"]').click()
  await expect(picker).toBeHidden()
  await expect(access).toHaveAttribute('data-pivot', 'who:root')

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

  // Ada, picked: Access is hers, every verdict of hers asked of the instance as her
  await page.getByTestId('view-as-search').fill('Ada')
  await expect(page.locator('[data-identity="ada"]')).toBeVisible()
  const since = seen.reads.length
  await page.locator('[data-identity="ada"]').click()
  await expect(picker).toBeHidden()
  await expect(access).toHaveAttribute('data-viewer', 'ada')
  await expect(access).toHaveAttribute('data-pivot', 'who:ada')
  await expect(identity).toContainText('Ada Lovelace')
  await expect(inspector.locator('[data-access-title]')).toHaveText('Ada Lovelace')
  const ticket = inspector.locator(`[data-access-row="${TICKET}"]`)
  await expect(ticket.locator('[data-op="read"]')).toHaveText('reads 1/3')
  expect(new Set(asOf(seen, 'can', since))).toEqual(new Set(['ada']))
  expect(new Set(asOf(seen, 'seen', since))).toEqual(new Set(['ada']))

  // the Nodes of a Class, each as she reads it: one, and that one with a value withheld
  await ticket.click()
  await expect(access).toHaveAttribute('data-pivot', `thing:${TICKET}`)
  const nodes = page.getByTestId('access-nodes')
  await expect(nodes.locator('[data-access-node="t1"]')).toHaveAttribute('data-outcome', 'refused')
  await expect(nodes.locator('[data-access-node="t2"]')).toHaveAttribute('data-outcome', 'partly')
  await nodes.locator('[data-access-node="t2"]').click()
  const node = page.getByTestId('access-node')
  await expect(node).toHaveAttribute('data-node', 't2')
  const values = node.getByTestId('access-values')
  await expect(values.locator('[data-property="title"]')).toContainText('Refund request')
  await expect(values.locator('[data-property="status"]')).toHaveAttribute('data-withheld', 'true')
  await expect(values.locator('[data-property="status"]')).not.toContainText('waiting')
  expect(new Set(asOf(seen, 'nodes', since))).toEqual(new Set(['root']))

  // and back to You: the root's access again, which the instance is asked nothing of
  const before = seen.reads.length
  await identity.click()
  await picker.locator('[data-viewer="root"]').click()
  await expect(access).toHaveAttribute('data-viewer', 'root')
  await expect(access).toHaveAttribute('data-pivot', 'who:root')
  await expect(inspector.locator('[data-access-title]')).toHaveText('You')
  expect(asOf(seen, 'can', before)).not.toContain('root')
})

test('in Live, an identity the instance refuses to be viewed as is said so on Access, and why, never as one that reads nothing', async ({
  page,
  request,
}) => {
  await liveOnFixture(page, request, 'finder', { viewRefused: true })
  await openSchema(page)
  await dataTabButton(page, 'access').click()
  const access = page.getByTestId('live-access')
  await expect(access).toHaveAttribute('data-state', 'ready')

  await page.getByTestId('access-identity').click()
  await page.getByTestId('view-as-search').fill('Ada')
  await page.locator('[data-identity="ada"]').click()

  // one short label, the instance's reason on hover; no failure, nothing drawn as if she read nothing
  await expect(access).toHaveAttribute('data-viewer', 'ada')
  const refused = page.getByTestId('access-refused')
  await expect(refused).toHaveText('Can’t view as Ada Lovelace')
  await expect(page.getByTestId('access-failed')).toHaveCount(0)
  await expect(
    page.locator(`[data-access-pivot] [data-access-row="${TICKET}"] [data-verdict="refused"]`),
  ).toHaveCount(0)
  await refused.hover()
  await expect(page.getByRole('tooltip')).toContainText(VIEW_REFUSED)

  // You again: the root's access
  await page.getByTestId('access-identity').click()
  await page.getByTestId('view-as').locator('[data-viewer="root"]').click()
  await expect(access).toHaveAttribute('data-pivot', 'who:root')
  await expect(refused).toHaveCount(0)
})
