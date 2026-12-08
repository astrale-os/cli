import {
  FIXTURE_ID,
  expect,
  indexRow,
  inspector,
  lensButton,
  liveOn,
  openSchema,
  sceneBox,
  sceneCanvas,
  sceneLink,
  test,
  type Page,
} from './test'

/**
 * What a Domain requires, under Rules. The fixture binds three Roles of its own and two of the
 * Kernel's: the installed Domain holds `graph.reader` and `graph.writer` and may grant `manager`;
 * `manager` includes `agent` and may grant it, `agent` includes `viewer`. Its own rules check
 * `agent` (Ticket update) and `manager` (Ticket delete). It asks three scopes: read on the
 * Kernel's Identity, read and traverse on the payments Payout it imports, call on the Kernel's
 * `query`.
 *
 * The Index lists them under Rules, Roles then Scopes, each opening its page, and the Roles button
 * turns the canvas to the Roles graph; where they cannot be read, both say so.
 */

const KERNEL = 'kernel.astrale.ai'
const READER = `role.${KERNEL}:core.graph.reader`
const PAYOUT = 'class.payments.studio-demo.astrale.ai:class.Payout'
const ROLE_IDS = [
  'role.agent',
  'role.manager',
  'role.viewer',
  READER,
  `role.${KERNEL}:core.graph.writer`,
]

async function openRules(page: Page) {
  await openSchema(page)
  await lensButton(page, 'rules').click()
  await expect(lensButton(page, 'rules')).toHaveAttribute('aria-pressed', 'true')
}

/** The fixture's bundle as `change` makes it, answered in place of the server's. */
async function bundleAs(page: Page, change: (bundle: Record<string, any>) => Record<string, any>) {
  await page.route(`**/api/domain/${encodeURIComponent(FIXTURE_ID)}/bundle**`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: change(await response.json()) })
  })
}

test('the Rules Index lists the Roles the Domain binds and the scopes it asks, and the Roles button draws them as a graph', async ({
  page,
}) => {
  await openRules(page)
  const roles = page.getByTestId('roles-control')
  await expect(roles).toHaveText(/Roles\s*5/)
  await expect(roles).toHaveAttribute('aria-pressed', 'false')

  for (const id of ROLE_IDS) await expect(indexRow(page, id)).toBeVisible()
  // another Domain's Role reads its Domain quietly after its name
  await expect(indexRow(page, READER)).toContainText('graph.reader')
  await expect(indexRow(page, READER)).toContainText('Kernel')

  // each scope: what it is on, its Domain, the operations it holds
  const payout = indexRow(page, `scope.${PAYOUT}`)
  await expect(payout).toContainText('Payments')
  await expect(payout.locator('[data-op-mark]')).toHaveCount(2)
  await expect(payout.locator('[data-op-mark="read"]')).toHaveAttribute('title', 'May read')
  const query = indexRow(page, `scope.function.${KERNEL}:function.query`)
  await expect(query.locator('[data-op-mark="call"]')).toHaveAttribute('title', 'May call')

  // a Role opens its panel while the canvas keeps the rules
  await indexRow(page, 'role.agent').click()
  const agent = page.locator('[data-role-page="role.agent"]')
  await expect(agent).toBeVisible()
  await expect(agent.locator('[data-requirement-facts]')).toContainText(/Included by\s*manager/)
  await expect(agent.locator('[data-role-sites]')).toContainText('Ticket (update)')
  await expect(sceneBox(page, 'class.Ticket')).toBeVisible()

  // a scope opens its page as a Role does, and lights what it is on: who holds it, what it is on,
  // what it allows
  await payout.click()
  await expect(sceneBox(page, PAYOUT)).toHaveAttribute('data-emphasis', 'lit')
  await expect(sceneBox(page, 'class.Ticket')).toHaveAttribute('data-emphasis', 'dim')
  const scope = page.locator(`[data-scope-page="scope.${PAYOUT}"]`)
  await expect(scope.locator('[data-requirement-facts]')).toContainText(/Held by\s*this Domain/)
  await expect(scope.locator('[data-allows] [data-scope-check]')).toContainText([
    'Payout.read',
    'Payout.traverse',
  ])
  // what it is on opens that Class
  await scope.locator(`[data-scope-on="${PAYOUT}"]`).getByRole('button').click()
  await expect(page.locator('[data-scope-page]')).toHaveCount(0)
  await expect(inspector(page)).toContainText('Payout')

  // one on a function Studio reads only by name says so
  await query.click()
  await expect(
    page.locator(`[data-scope-page="scope.function.${KERNEL}:function.query"]`),
  ).toContainText('Studio reads only the name of Kernel’s function.')

  // the Roles button turns the canvas to the Roles graph
  await roles.click()
  await expect(roles).toHaveAttribute('aria-pressed', 'true')
  for (const id of ['roles.domain', ...ROLE_IDS]) await expect(sceneBox(page, id)).toBeVisible()
  await expect(sceneBox(page, 'class.Ticket')).toHaveCount(0)
  // own Roles and another Domain's read apart; the installed Domain holds the Kernel's
  await expect(sceneBox(page, READER)).toContainText('Kernel')
  await expect(sceneBox(page, 'roles.domain')).toContainText('this Domain, installed')
  await expect(sceneBox(page, 'roles.domain')).toContainText('grants manager')
  // a line per member: a Role includes another, the Domain holds one; the granters a key on the card
  await expect(sceneLink(page, 'role.agent')).toHaveCount(1)
  await expect(sceneLink(page, 'role.agent')).toHaveAttribute('data-link-mark', /\bincludes\b/)
  await expect(sceneLink(page, READER)).toHaveAttribute('data-link-mark', /\bholds\b/)
  await expect(sceneBox(page, 'role.agent')).toContainText('manager')
  // the Index lists the same, and stays
  await expect(indexRow(page, 'role.manager')).toBeVisible()

  // a Role reads who holds and grants it
  await sceneBox(page, 'role.manager').click()
  const panel = page.locator('[data-role-page="role.manager"]')
  await expect(panel).toBeVisible()
  const facts = panel.locator('[data-requirement-facts]')
  await expect(facts).toContainText('No member')
  await expect(facts).toContainText('Includes')
  await expect(facts).toContainText('Granted by')
  await expect(facts).toContainText('this Domain')
  await expect(facts).toContainText('Grants')
  await expect(panel.locator('[data-allows]')).toContainText('Ticket (delete)')

  // a link to a rule leaves the Roles graph for the rules
  await panel.locator('[data-role-sites]').getByRole('button', { name: 'Ticket' }).click()
  await expect(roles).toHaveAttribute('aria-pressed', 'false')
  await expect(sceneBox(page, 'class.Ticket')).toBeVisible()
})

test('in Live, the Roles are what the installed release binds', async ({ page }) => {
  await liveOn(page)
  await bundleAs(page, (bundle) => {
    const { requirements, ...overlay } = bundle.overlay
    return {
      ...bundle,
      overlay,
      installed: { instance: 'local', origin: bundle.ir.domain },
      release: {
        implemented: [],
        views: [],
        roles: requirements.roles,
        scopes: requirements.scopes,
      },
    }
  })
  await openRules(page)
  await page.getByTestId('roles-control').click()
  await sceneBox(page, 'roles.domain').click()
  const holder = page.locator('[data-role-page="roles.domain"]')
  await expect(holder).toContainText('Holds')
  await expect(holder).toContainText('graph.reader')
  await expect(holder).toContainText('graph.writer')
  await expect(holder).toContainText('manager')
})

test('where the requirements cannot be read, the Rules say so, never an empty graph; where there are none, no Roles button', async ({
  page,
}) => {
  let requirements: Record<string, unknown> = {
    status: 'unknown',
    reason: 'Its Roles are not a list Studio reads.',
  }
  await bundleAs(page, (bundle) => ({ ...bundle, overlay: { ...bundle.overlay, requirements } }))
  await openRules(page)
  const roles = page.getByTestId('roles-control')
  await expect(roles).toHaveText(/Roles\s*\?/)
  await expect(indexRow(page, 'roles.unknown')).toContainText('Unknown')
  // one word, not one Role: the heading counts nothing
  await expect(indexRow(page, 'requirements.roles')).toHaveText('Roles')
  await roles.click()
  await expect(sceneCanvas(page).getByTestId('scene-empty')).toContainText(
    'Studio can’t tell which Roles CRM binds. Its Roles are not a list Studio reads.',
  )

  requirements = { status: 'declared', roles: [], scopes: [] }
  await page.reload()
  await expect(sceneBox(page, 'class.Ticket')).toBeVisible({ timeout: 60_000 })
  await expect(roles).toHaveCount(0)
  await expect(indexRow(page, 'role.agent')).toHaveCount(0)
})
