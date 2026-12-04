import {
  clearScenarios,
  datasetLabel,
  expect,
  fixtureBundle,
  openSupportDesk,
  test,
  type Page,
} from './test'

/**
 * The Domain's Queries reach the Studio with what they read and what they take: Live's Query runs
 * them on the instance. A dataset is read under Access and Scenarios, under one bar that says the
 * dataset, its size and the question.
 *
 * The fixture declares three Queries: `ticketsAboutAccount` takes a Company and an optional status
 * and reads each Ticket about it with that Company and who raised it; `ticketPage` takes one
 * Ticket; `companies` takes nothing.
 */

const level = (page: Page) => page.getByTestId('data-level')
const bar = (page: Page) => page.getByTestId('question-bar')
const barTitle = (page: Page) => bar(page).locator('[data-ask-title]')
const factor = (page: Page, times: number) => page.locator(`[data-ask-factor="${times}"]`)

test("the Domain's Queries reach the Studio with what they read and what they take", async ({
  request,
}) => {
  const { overlay } = await fixtureBundle(request)
  const queries = new Map(
    overlay.definitions.filter((one) => one.kind === 'query').map((one) => [one.id, one]),
  )
  expect([...queries.keys()].sort()).toEqual([
    'crm.company.all',
    'crm.ticket.about-account',
    'crm.ticket.page',
  ])
  const reads = (id: string) =>
    queries.get(id)!.effects?.map((effect) => `${effect.kind} ${effect.role} ${effect.class}`)

  expect(reads('crm.ticket.about-account')).toEqual([
    'read root Ticket',
    'read traverse AboutAccount',
    'read traverse Company',
    'read traverse RaisedBy',
    'read traverse Person',
  ])
  expect(queries.get('crm.ticket.about-account')!.input).toMatchObject({
    form: 'fields',
    fields: [
      {
        name: 'account',
        kind: 'node',
        optional: false,
        uses: [{ kind: 'node', class: 'Company' }],
      },
      {
        name: 'status',
        kind: 'value',
        optional: true,
        uses: [{ kind: 'property', class: 'Ticket', property: 'status' }],
      },
    ],
  })

  expect(reads('crm.ticket.page')).toEqual([
    'read root Ticket',
    'read traverse RaisedBy',
    'read traverse Person',
    'read traverse AboutAccount',
    'read traverse Company',
    'read traverse MessageOn',
    'read traverse Message',
  ])
  expect(queries.get('crm.ticket.page')!.input).toMatchObject({
    form: 'value',
    fields: [{ name: 'ticket', kind: 'node', optional: false }],
  })

  expect(reads('crm.company.all')).toEqual(['read root Company'])
  expect(queries.get('crm.company.all')!.input).toEqual({ form: 'none', fields: [] })
})

test('Access and Scenarios read the same dataset under the same bar, at the same size', async ({
  page,
  request,
}) => {
  await clearScenarios(request)
  await openSupportDesk(page)
  await expect(level(page)).toHaveAttribute('data-tab', 'access')
  await expect(datasetLabel(page)).toHaveText('Support desk')
  await expect(barTitle(page)).toHaveText('What anyone may read')
  await expect(bar(page)).toContainText('4 of 6 Nodes')

  await page.keyboard.press('7')
  await expect(level(page)).toHaveAttribute('data-tab', 'scenarios')
  await expect(barTitle(page)).toHaveText('Scenarios')
  await expect(bar(page)).toContainText('none kept on this dataset yet')

  // the size the dataset is read at is the reader's, on every tab
  await factor(page, 20).click()
  await expect(bar(page)).toContainText('82 Nodes · 120 Edges')
  await page.keyboard.press('6')
  await expect(level(page)).toHaveAttribute('data-tab', 'access')
  await expect(factor(page, 20)).toHaveAttribute('aria-pressed', 'true')
  await expect(bar(page)).toContainText('of 82 Nodes')
})
