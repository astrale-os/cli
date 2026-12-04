import {
  chatAction,
  dataTabButton,
  datasetCard,
  datasetLabel,
  expect,
  FIXTURE_ID,
  indexRow,
  inspector,
  lensButton,
  liveOn,
  openDatasetCard,
  openSchema,
  PEER_ID,
  sceneBox,
  test,
  type Page,
} from './test'

/**
 * The breadcrumb says how far in the reader is — Project › Domain — and the Domain's tabs beside
 * it say what is read: Structure, Behavior, Rules and Views read the Schema, always; Access and
 * Scenarios read a dataset, in Live only. A Live tab opens the dataset last read on the Domain,
 * else its one readable dataset, else its Datasets page; the open dataset's label leads back to
 * that page. The selection is the thread: it survives every change of tab, so a Class selected on
 * the Schema is still selected when the reader comes back, and a dataset opened meanwhile stands
 * on that Class's Nodes.
 */

const crumbs = (page: Page) => page.getByTestId('level-breadcrumb')
const tabs = (page: Page) => page.getByTestId('lens-switch')
const dataLevel = (page: Page) => page.getByTestId('data-level')
const datasetsPage = (page: Page) => page.getByTestId('datasets-page')

const SUPPORT_DESK = './tests/datasets/support-desk.ts'
const BROKEN = './tests/datasets/broken.ts'

test('the Project opens the Project map, and a Domain card leads back to its Schema', async ({
  page,
}) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  await lensButton(page, 'behavior').click()

  await page.getByTestId('level-workspace').click()
  await expect(page.getByTestId('workspace-level')).toBeVisible()
  await expect(page.getByTestId('schema-level')).toHaveCount(0)
  await expect(page.getByTestId('level-workspace')).toHaveAttribute('aria-current', 'page')
  // the map has one view: no Domain tab to pick
  await expect(tabs(page)).toHaveCount(0)

  const card = sceneBox(page, `domain:${FIXTURE_ID}`)
  await expect(card).toContainText('CRM')
  await card.click()
  const domainPage = page.locator('[data-workspace-page="domain"]')
  await expect(domainPage).toHaveAttribute('data-domain-name', 'CRM')
  await domainPage.locator('[data-action="open-domain"]').click()

  // back on the Schema, through the lens it was left in
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  await expect(sceneBox(page, 'class.Invoice')).toBeVisible()
})

test('a round trip through the Project map keeps the selection', async ({ page }) => {
  await openSchema(page)
  await sceneBox(page, 'class.Invoice').click()
  await page.getByTestId('level-workspace').click()
  await sceneBox(page, `domain:${FIXTURE_ID}`).click()
  await page.locator('[data-workspace-page="domain"] [data-action="open-domain"]').click()
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await expect(sceneBox(page, 'class.Invoice')).toHaveAttribute('data-selected', 'true')
  await expect(inspector(page).getByRole('heading', { name: 'Invoice', exact: true })).toBeVisible()
})

test('in Live, Access opens the one dataset the Domain can read, and a Build tab returns with the selection kept', async ({
  page,
}) => {
  await liveOn(page)
  await openSchema(page)
  // the breadcrumb names the Project and the Domain, and nothing else
  await expect(crumbs(page).locator('[data-testid^="level-"]')).toHaveCount(2)
  await expect(tabs(page)).toHaveAttribute('data-live', 'on')
  await expect(lensButton(page, 'structure')).toHaveAttribute('aria-pressed', 'true')
  await expect(dataTabButton(page, 'access')).toHaveAttribute('aria-pressed', 'false')
  await sceneBox(page, 'class.Ticket').click()
  await expect(sceneBox(page, 'class.Ticket')).toHaveAttribute('data-selected', 'true')

  // the fixture references Support desk and one it cannot read: Support desk opens, read whole,
  // standing on the Tickets: the selection carried over from the Schema
  await dataTabButton(page, 'access').click()
  await expect(dataLevel(page)).toHaveAttribute('data-state', 'ready')
  await expect(dataLevel(page)).toHaveAttribute('data-dataset', 'support-desk')
  await expect(dataLevel(page)).toHaveAttribute('data-tab', 'access')
  await expect(page).toHaveURL(/\/data\?dataset=\.%2Ftests%2Fdatasets%2Fsupport-desk\.ts/)
  await expect(dataTabButton(page, 'access')).toHaveAttribute('aria-pressed', 'true')
  await expect(datasetLabel(page)).toHaveText('Support desk')
  await expect(page.getByTestId('schema-level')).toHaveCount(0)
  await expect(indexRow(page, 'class.Ticket')).toHaveAttribute('aria-selected', 'true')
  const panel = page.locator('[data-data-panel]')
  await expect(panel).toContainText('Ticket')
  await expect(panel).toContainText('2 in this dataset.')
  await page.keyboard.press('7')
  await expect(dataLevel(page)).toHaveAttribute('data-tab', 'scenarios')

  await lensButton(page, 'structure').click()
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await expect(datasetLabel(page)).toHaveCount(0)
  await expect(sceneBox(page, 'class.Ticket')).toHaveAttribute('data-selected', 'true')
  await expect(inspector(page).getByRole('heading', { name: 'Ticket', exact: true })).toBeVisible()

  // the same two moves from the keyboard, and from the palette, which names tabs and no level
  await page.keyboard.press('6')
  await expect(dataLevel(page)).toHaveAttribute('data-dataset', 'support-desk')
  await page.keyboard.press('1')
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByPlaceholder('Search the schema…').fill('level')
  await expect(page.getByRole('option', { name: /Data level|Schema level/ })).toHaveCount(0)
  await page.getByPlaceholder('Search the schema…').fill('access')
  await page.getByRole('option').filter({ hasText: 'live · 6' }).click()
  await expect(dataLevel(page)).toHaveAttribute('data-dataset', 'support-desk')
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByPlaceholder('Search the schema…').fill('structure')
  await page.getByRole('option').filter({ hasText: 'tab · 1' }).click()
  await expect(page.getByTestId('schema-level')).toBeVisible()
})

test('turning Live off reads the Schema again, on the lens it was left in, and closes the Live tabs', async ({
  page,
}) => {
  await liveOn(page)
  await openSchema(page)
  await lensButton(page, 'behavior').click()
  await expect(page.getByTestId('schema-level')).toHaveAttribute('data-lens', 'behavior')

  await dataTabButton(page, 'scenarios').click()
  await expect(dataLevel(page)).toHaveAttribute('data-state', 'ready')
  await expect(dataLevel(page)).toHaveAttribute('data-tab', 'scenarios')

  await page.keyboard.press('l')
  await expect(tabs(page)).toHaveAttribute('data-live', 'off')
  await expect(page.getByTestId('schema-level')).toHaveAttribute('data-lens', 'behavior')
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/[?&]lens=behavior\b/)
  await expect(dataTabButton(page, 'scenarios')).toBeDisabled()
  // a digit for a closed tab reads nothing
  await page.keyboard.press('7')
  await expect(page.getByTestId('schema-level')).toHaveAttribute('data-lens', 'behavior')
  await expect(dataLevel(page)).toHaveCount(0)
})

test('the label leads to the Datasets page, and Access reopens the dataset last read, across a reload', async ({
  page,
}) => {
  await liveOn(page)
  const domain = `/domain/${encodeURIComponent(FIXTURE_ID)}`
  await page.goto(`${domain}/data?dataset=${encodeURIComponent(SUPPORT_DESK)}&tab=access`)
  await expect(dataLevel(page)).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })

  await datasetLabel(page).click()
  await expect(datasetsPage(page)).toHaveAttribute('data-state', 'some')
  await expect(page).toHaveURL(/\/data\?tab=access$/)
  await expect(datasetCard(page, SUPPORT_DESK)).toBeVisible()
  await expect(datasetCard(page, BROKEN)).toHaveAttribute('data-standing', 'unreadable')
  // the page is a place of its own: Back and Forward cross it
  await page.goBack()
  await expect(dataLevel(page)).toHaveAttribute('data-dataset', 'support-desk')
  await page.goForward()
  await expect(datasetsPage(page)).toBeVisible()

  // a dataset that cannot be read is the reader's choice too, and its level says why
  await openDatasetCard(page, BROKEN)
  await expect(dataLevel(page)).toHaveAttribute('data-state', 'failed')
  await expect(datasetLabel(page)).toHaveText('broken')
  await lensButton(page, 'structure').click()
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await dataTabButton(page, 'access').click()
  await expect(dataLevel(page)).toHaveAttribute('data-state', 'failed')
  await expect(dataLevel(page)).toHaveAttribute('data-dataset-path', BROKEN)

  // kept in the browser: a reload, then Access, opens it again
  await datasetLabel(page).click()
  await openDatasetCard(page, SUPPORT_DESK)
  await expect(dataLevel(page)).toHaveAttribute('data-state', 'ready')
  await page.goto(domain)
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await dataTabButton(page, 'access').click()
  await expect(dataLevel(page)).toHaveAttribute('data-dataset', 'support-desk')
})

test('the Domain crumb switches Domain, and Access reads only what that one declares', async ({
  page,
}) => {
  await liveOn(page)
  await openSchema(page)
  const domainCrumb = page.getByTestId('level-domain')
  await expect(domainCrumb).toContainText('CRM')
  await domainCrumb.click()
  await page.getByRole('menuitemradio', { name: 'Ops' }).click()
  await expect(domainCrumb).toContainText('Ops')
  await expect(page.getByTestId('schema-level')).toBeVisible()
  await expect(sceneBox(page, 'class.Invoice')).toHaveCount(0)

  await dataTabButton(page, 'access').click()
  await expect(datasetsPage(page)).toHaveAttribute('data-state', 'none')
  await expect(datasetCard(page, SUPPORT_DESK)).toHaveCount(0)
  await lensButton(page, 'structure').click()

  await domainCrumb.click()
  await page.getByRole('menuitemradio', { name: 'CRM' }).click()
  await expect(sceneBox(page, 'class.Invoice')).toBeVisible({ timeout: 60_000 })
  await expect(crumbs(page)).toContainText('CRM')
})

/** Counts the turns submitted to the agent from now on: a prepared request is never one. */
function submissions(page: Page): () => number {
  let submitted = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/agent/submit')) submitted += 1
  })
  return () => submitted
}

/** Asks for a Dataset through `ask`, and reads the unsent request the agent's composer then holds. */
async function askForDataset(page: Page, ask: () => Promise<void>): Promise<string> {
  const opened = chatAction(page, 'open')
  await ask()
  const chat = (await (await opened).json()) as { id: string }
  const composer = page.locator('[data-agent-composer]')
  await expect(composer).toHaveValue(
    /^Write a demo Dataset for the ops\.studio-demo\.astrale\.ai Domain/,
  )
  const request = await composer.inputValue()
  await page.request.post('/api/agent/chats', { data: { action: 'close', chatId: chat.id } })
  return request
}

test('a Domain with no Dataset opens, in Live, a Datasets page that shows the code and asks', async ({
  page,
}) => {
  const submitted = submissions(page)
  await liveOn(page)
  await page.goto(`/domain/${PEER_ID}`)
  await expect(page.getByTestId('schema-level')).toBeVisible()

  await dataTabButton(page, 'access').click()
  await expect(page).toHaveURL(/\/data\?tab=access$/)
  const datasets = datasetsPage(page)
  await expect(datasets).toHaveAttribute('data-state', 'none')
  const empty = datasets.locator('[data-no-dataset="page"]')
  await expect(empty).toContainText(
    'A Dataset is a small graph of Nodes and Edges, written in code: Query, Access and Scenarios read it.',
  )
  // where one is declared waits under a disclosure
  const declaration = empty.locator('[data-no-dataset="declaration"]')
  await expect(declaration.getByText('export default defineDataset', { exact: false })).toBeHidden()
  await declaration.getByText('Write one yourself').click()
  await expect(empty).toContainText('export default defineDataset(schema, { id, title, graph })')
  await expect(empty).toContainText(
    "tests: tests({ datasets: [dataset('./tests/datasets/<name>.ts')] })",
  )
  const request = await askForDataset(page, () =>
    empty.getByRole('button', { name: 'Ask the agent to write one' }).click(),
  )
  expect(request).toContain("tests: tests({ datasets: [dataset('./tests/datasets/<name>.ts')] })")
  // the request is prepared beside the page, which stays where it was
  await expect(datasets).toHaveAttribute('data-state', 'none')
  expect(submitted()).toBe(0)
})
