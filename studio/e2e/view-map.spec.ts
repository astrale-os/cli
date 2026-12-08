import {
  drawnBoxes,
  drawnLinks,
  expect,
  inspector,
  lensButton,
  openSchema,
  sceneBox,
  sceneCanvas,
  sceneLink,
  test,
  type Page,
} from './test'

/**
 * Views draws each View as a map of its screens: a card for each page its router declares, a pill
 * for each frame it wraps round some of them (a menu), an arrow for each link the code writes,
 * named by its words. Screens whose routes nest together share a section; the screen the View
 * opens on wears a house. A link whose target the reading cannot tell ends on a dashed pill that
 * says so, why on hover. Each card says what its screen is for: what it shows, changes and calls.
 *
 * Selected, a screen, a link or a section opens its page in the Inspector: where it sits, where
 * it leads and what leads to it, what it reads and changes by Domain, each with its code.
 *
 * The fixture's one View, `overview`, is a CRM desk of nine screens under a menu, read from its
 * frontend's router (`fixture/frontend/`): accounts, tickets, billing under a menu of its own,
 * and settings.
 */

// a desktop window: the map of nine screens fits it near its reading size, each card's words drawn
test.use({ viewport: { width: 1600, height: 1000 } })

const P = (id: string) => `page.overview:${id}`
const goes = (from: string, to: string) => `goes.${P(from)}→${P(to)}`
const away = (from: string) => `away.${P(from)}`
const screenPage = (page: Page, id: string) => page.locator(`[data-inspector-page="${P(id)}"]`)
const to = (page: Page, target: string) => page.locator(`[data-inspector-link="${target}"]`)
const codeDialog = (page: Page) => page.locator('[data-code-dialog]')

async function openMap(page: Page) {
  await openSchema(page)
  await page.keyboard.press('4')
  await expect(lensButton(page, 'views')).toHaveAttribute('aria-pressed', 'true')
  await expect(sceneBox(page, P('/'))).toBeVisible({ timeout: 60_000 })
}

test('one View of many routes is a map: its sections, the screen it opens on, each link its code writes', async ({
  page,
}) => {
  await openMap(page)

  // each screen a card, each menu a pill, where lost links end a dashed pill
  await expect
    .poll(async () => (await drawnBoxes(page)).sort())
    .toEqual(
      [
        P('layout:'),
        P('/'),
        P('/settings'),
        P('/accounts'),
        P('/accounts/$accountId'),
        P('/tickets'),
        P('/tickets/new'),
        P('/tickets/$ticketId'),
        P('layout:/_billing'),
        P('/billing/invoices'),
        P('/billing/invoices/$invoiceId'),
        away('/tickets/$ticketId'),
        away('layout:/_billing'),
      ].sort(),
    )
  // in the View's frame, those whose routes nest together in a section
  const region = (id: string) => page.locator(`[data-region-header="${id}"]`)
  await expect(region('view.overview')).toContainText('Overview')
  await expect(region('section.overview:/accounts')).toContainText('Accounts')
  await expect(region('section.overview:/tickets')).toContainText('Tickets')
  await expect(region('section.overview:layout:/_billing')).toContainText('Billing')

  // the screen it opens on wears a house, and no other
  await expect(sceneBox(page, P('/')).locator('[data-emblem="start"]')).toHaveAttribute(
    'title',
    'Opens here',
  )
  await expect(sceneCanvas(page).locator('.scene-box [data-emblem="start"]')).toHaveCount(1)

  // each card says what its screen is for, by verb, what it counts on hover; a path's
  // parameters read as words
  const ticket = sceneBox(page, P('/tickets/$ticketId'))
  await expect(ticket).toContainText('/tickets/ticketId')
  const tallies = ticket.locator('.scene-box-tally')
  await expect(tallies).toHaveText(['shows 4', 'updates 1'])
  await expect(tallies.first()).toHaveAttribute('title', 'Shows Company, Message, Person, Ticket')
  await expect(sceneBox(page, P('/tickets/new')).locator('.scene-box-tally')).toHaveText([
    'creates 1',
    'links 2',
  ])
  // and the other Domain that sets its screen apart
  await expect(sceneBox(page, P('/'))).toContainText('Payments')

  // each link the code writes is one arrow, a menu's on every screen faint until lit
  expect(await drawnLinks(page)).toEqual(
    expect.arrayContaining([
      goes('layout:', '/'),
      goes('layout:', '/tickets'),
      goes('/', '/accounts'),
      goes('/accounts', '/accounts/$accountId'),
      goes('/accounts/$accountId', '/tickets/$ticketId'),
      goes('/tickets/new', '/tickets/$ticketId'),
      goes('layout:/_billing', '/billing/invoices'),
      away('/tickets/$ticketId'),
    ]),
  )
  await expect(sceneLink(page, goes('layout:', '/tickets'))).toHaveAttribute('data-ambient', 'true')
  await expect(
    sceneLink(page, goes('/accounts/$accountId', '/tickets/$ticketId')),
  ).not.toHaveAttribute('data-ambient')
  // named by its words; a link named after where it leads says nothing more
  const label = (text: string) =>
    sceneCanvas(page)
      .locator('.scene-label')
      .filter({ hasText: new RegExp(`^${text}$`) })
  await expect(label('Open the ticket').first()).toBeVisible()
  await expect(label('See the open tickets')).toHaveCount(1)
  await expect(label('Tickets')).toHaveCount(0)

  // the links the reading cannot follow end on a dashed pill, why on hover
  const lost = sceneBox(page, away('/tickets/$ticketId'))
  await expect(lost).toHaveAttribute('data-absent', 'true')
  await expect(lost).toHaveText('Link target unknown')
  await expect(lost.locator('.scene-box-header')).toHaveAttribute(
    'title',
    'Where the link leads is computed in code.',
  )
})

test('a screen, a link and a section selected say where each sits and leads, and what a screen reads and changes, its code a click away', async ({
  page,
}) => {
  await openMap(page)

  // a screen selected is the address
  await sceneBox(page, P('/tickets/$ticketId')).click()
  await expect
    .poll(() => new URL(page.url()).searchParams.get('select'))
    .toBe(P('/tickets/$ticketId'))
  const ticket = screenPage(page, '/tickets/$ticketId')
  await expect(ticket.getByRole('heading', { name: 'Ticket', exact: true })).toBeVisible()
  const facts = ticket.locator('[data-inspector-page-facts]')
  await expect(facts).toContainText('/tickets/$ticketId · takes ticketId')
  await expect(facts.locator(`[data-inspector-link="section.overview:/tickets"]`)).toHaveText(
    'Tickets',
  )
  // where it leads: a link the reading cannot follow says so, why on hover
  const lost = ticket.locator('[data-page-link-unknown]')
  await expect(lost).toHaveText('Link target unknown')
  await lost.locator('[data-state-chip]').hover()
  await expect(page.getByRole('tooltip')).toHaveText('Where the link leads is computed in code.')
  // what leads to it
  await expect(ticket.locator('[data-inspector-page-from] [data-screen-name]')).toHaveText([
    'Account',
    'Tickets',
    'New ticket',
  ])
  // what it reads and changes, by Domain: its Query with what it shows, its Mutation with what
  // it changes
  const crm = ticket.locator('[data-inspector-screen-domain]')
  await expect(crm).toHaveCount(1)
  await expect(crm.locator('[data-screen-group="Shows"]')).toContainText('ticket · page')
  await expect(crm.locator('[data-screen-shown]')).toContainText('Ticket')
  await expect(crm.locator('[data-screen-group="Changes"]')).toContainText('ticket · close')
  await expect(crm.locator('[data-screen-changes]')).toHaveText('updates Ticket')
  await expect(ticket).not.toContainText('crm.ticket')
  // its code opens on its route
  await facts.locator('[data-code-open]').click()
  await expect(codeDialog(page).locator('[data-code-path]')).toHaveText(
    /^frontend\/src\/main\.tsx:\d+$/,
  )
  await expect(codeDialog(page).locator('[data-code-mark]').first()).toContainText('ticketRoute')
  await page.keyboard.press('Escape')
  await expect(codeDialog(page)).toHaveCount(0)

  // a screen that leads on: its links by where they lead and their words, each a way to it
  await ticket
    .locator('[data-inspector-page-from]')
    .locator(to(page, P('/accounts/$accountId')))
    .click()
  const account = screenPage(page, '/accounts/$accountId')
  await expect(account.locator('[data-page-link] [data-screen-name]')).toHaveText([
    'Accounts',
    'Ticket',
    'New ticket',
  ])
  const opens = goes('/accounts/$accountId', '/tickets/$ticketId')
  await expect(account.locator(`[data-page-link="/tickets/$ticketId"]`)).toContainText(
    '“Open the ticket”',
  )
  await account.locator(`[data-inspector-link="${opens}"]`).click()

  // a link selected: its ends, its words, its code; the map lights it
  const link = page.locator(`[data-inspector-link-page="${opens}"]`)
  await expect(link.getByRole('heading', { name: 'Account → Ticket' })).toBeVisible()
  await expect(link.locator('[data-inspector-link-facts] [data-screen-name]')).toHaveText([
    /^Account/,
    /^Ticket/,
  ])
  await expect(link.locator('[data-inspector-link-words]')).toContainText('“Open the ticket”')
  await expect(sceneLink(page, opens)).toHaveAttribute('data-selected', 'true')
  await link.locator('[data-inspector-link-code] [data-code-open]').click()
  await expect(codeDialog(page).locator('[data-code-path]')).toHaveText(
    'frontend/src/screens/accounts.tsx:29',
  )
  const line = codeDialog(page).locator('[data-code-line="29"]')
  await expect(line).toHaveAttribute('data-code-mark', '')
  await expect(line).toContainText('to="/tickets/$ticketId"')
  await page.keyboard.press('Escape')

  // its section: the screens in it, and the screens a person enters it from
  await link
    .locator('[data-inspector-link-facts]')
    .locator(to(page, P('/tickets/$ticketId')))
    .click()
  await screenPage(page, '/tickets/$ticketId')
    .locator('[data-inspector-link="section.overview:/tickets"]')
    .click()
  const section = page.locator('[data-inspector-section="section.overview:/tickets"]')
  await expect(section.locator('[data-inspector-section-screens] [data-screen-name]')).toHaveText([
    /^Tickets/,
    /^Ticket\b/,
    /^New ticket/,
  ])
  await expect(section.locator('[data-inspector-section-from] [data-screen-name]')).toHaveText([
    'Desk',
    'Overview',
    'Account',
  ])
})

test('a menu round some screens says which, and where its lost link would lead; a use opens its page, and leads back', async ({
  page,
}) => {
  await openMap(page)

  // billing's own menu wraps two screens, and links to a page no route declares
  await sceneBox(page, P('layout:/_billing')).click()
  const billing = screenPage(page, 'layout:/_billing')
  await expect(billing.locator('[data-title-kicker]')).toHaveText(/^Frame · Overview$/i)
  await expect(billing.locator('[data-inspector-page-facts]')).toContainText(
    '2 of the View’s 9 screens',
  )
  await expect(billing.locator('[data-page-link] [data-screen-name]')).toHaveText(['Invoices'])
  // the dashed pill it leads to opens the link: why the reading lost it, and its code
  await sceneBox(page, away('layout:/_billing')).click()
  const lost = page.locator(`[data-inspector-link-page="${away('layout:/_billing')}"]`)
  await expect(lost.locator('[data-inspector-link-facts]')).toContainText('Link target unknown')
  const why = lost.locator('[data-inspector-untold]')
  await expect(why).toContainText(
    'The link leads to /billing/reports, which is none of the screens Studio read.',
  )
  await expect(why.locator('[data-code-open^="frontend/src/screens/billing.tsx:"]')).toBeVisible()

  // a use opens its page, read through Views: the screens that run it, each a way back
  await sceneBox(page, P('/billing/invoices/$invoiceId')).click()
  const invoice = screenPage(page, '/billing/invoices/$invoiceId')
  await invoice
    .locator('[data-screen-group="Changes"]')
    .locator('[data-inspector-link="mutation.crm.invoice.settle"]')
    .click()
  await expect(page).toHaveURL(/[?&]select=mutation\.crm\.invoice\.settle\b/)
  const read = inspector(page)
  await expect(read).toHaveAttribute('data-inspector-lens', 'views')
  // another question is another lens: what it runs, on Behavior
  await read.locator('[data-lens-switch="behavior"]').click()
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('4')
  const reaching = inspector(page).locator('[data-inspector-pages-reaching]')
  await expect(reaching).toContainText('Invoice')
  await reaching.locator(`[data-inspector-link="${P('/billing/invoices/$invoiceId')}"]`).click()
  await expect(screenPage(page, '/billing/invoices/$invoiceId')).toBeVisible()
  await expect(sceneBox(page, P('/billing/invoices/$invoiceId'))).toHaveAttribute(
    'data-selected',
    'true',
  )
})
