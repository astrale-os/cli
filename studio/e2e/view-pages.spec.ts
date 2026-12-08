import type { DomainAnatomy, ViewPage, ViewReachRead } from '@shared/contracts/schema'

import {
  expect,
  FIXTURE_ID,
  indexRail,
  inspector,
  lensButton,
  openSchema,
  test,
  type Page,
} from './test'

/**
 * Views draws a View as its screens: one card for each page its router declares, the one it opens
 * on first, then by clicks from it, each saying how much it shows, runs and changes and which other
 * Domains it reaches. A screen opened says where it leads, what leads to it, and everything it uses
 * — grouped by Domain, each a way to the lens that answers it. What Studio cannot tell is said
 * last, in a few words, why on hover, with its code.
 *
 * The fixture's View has no code, so the server's reading of one is stood in for here: a support
 * desk of five pages under one layout, over the fixture's own functions, Queries and Classes, and
 * one call into the Kernel. How pages are read from a frontend's sources is the server's tests'.
 */

const page_ = (path: string, more: Partial<ViewPage> = {}): ViewPage => ({
  id: path,
  path,
  params: [],
  file: 'frontend/src/app.tsx',
  line: 12,
  calls: [],
  definitions: [],
  reads: [],
  links: [],
  unresolved: [],
  ...more,
})
const at = (line: number) => [{ file: 'frontend/src/app.tsx', line }]
const to = (path: string, label?: string) => ({
  to: path,
  ...(label === undefined ? {} : { label }),
  sites: at(20),
})

/** A Method of the Kernel, which the fixture's Schema holds: a call into another Domain. */
const WHOAMI = 'kernel.astrale.ai:class.Identity.whoami'

const DESK: ViewReachRead = {
  status: 'read',
  scope: 'view',
  sharedWith: [],
  entries: ['frontend/src/main.tsx'],
  files: 6,
  calls: [
    { key: 'Invoice.remind', sites: at(61) },
    { key: 'Invoice.settle', sites: at(60) },
    { key: 'escalateTicket', sites: at(44) },
    { key: WHOAMI, sites: at(45) },
  ],
  definitions: [{ kind: 'query', id: 'crm.ticket.page', sites: at(43) }],
  reads: [
    { class: 'Invoice', definitions: [], sites: at(59) },
    { class: 'Ticket', definitions: ['crm.ticket.page'], sites: [] },
  ],
  ownDefinitions: [],
  gaps: [],
  pages: {
    router: 'tanstack-file',
    gaps: [],
    pages: [
      page_('', {
        id: 'layout:',
        layout: true,
        name: 'DeskFrame',
        frames: ['/', '/about', '/invoices', '/tickets', '/tickets/$ticketId'],
        links: [to('/invoices', 'Invoices'), to('/tickets', 'Tickets')],
      }),
      page_('/', { name: 'Home', links: [to('/tickets', 'See the open tickets')] }),
      page_('/about', { name: 'About' }),
      page_('/invoices', {
        name: 'InvoicesPage',
        reads: [{ class: 'Invoice', definitions: [], sites: at(59) }],
        calls: [
          { key: 'Invoice.remind', sites: at(61) },
          { key: 'Invoice.settle', sites: at(60) },
        ],
      }),
      page_('/tickets', {
        name: 'Tickets',
        reads: [{ class: 'Ticket', definitions: [], sites: at(30) }],
        links: [to('/tickets/$ticketId')],
      }),
      page_('/tickets/$ticketId', {
        name: 'TicketView',
        params: ['ticketId'],
        line: 41,
        reads: [{ class: 'Ticket', definitions: ['crm.ticket.page'], sites: [] }],
        definitions: [{ kind: 'query', id: 'crm.ticket.page', sites: at(43) }],
        calls: [
          { key: 'escalateTicket', sites: at(44) },
          { key: WHOAMI, sites: at(45) },
        ],
        links: [to('/tickets', 'Back to the tickets')],
        unresolved: [
          {
            file: 'frontend/src/app.tsx',
            line: 52,
            reason: 'links to a page the code computes',
          },
        ],
      }),
    ],
  },
}

/** The fixture's anatomy as the server reads it, its one View served by the desk above. */
async function serveDesk(page: Page) {
  await page.route(
    (url) =>
      url.pathname === `/api/domain/${encodeURIComponent(FIXTURE_ID)}/anatomy` ||
      url.pathname === `/api/domain/${FIXTURE_ID}/anatomy`,
    async (route) => {
      const response = await route.fetch()
      const anatomy = (await response.json()) as DomainAnatomy
      anatomy.views = [
        {
          slug: 'overview',
          kind: 'spa',
          mount: '/overview',
          description: 'CRM overview.',
          reach: DESK,
        },
      ]
      await route.fulfill({ response, json: anatomy })
    },
  )
}

const P = (id: string) => `page.overview:${id}`
const views = (page: Page) => page.locator('[data-views-page="overview"]')
const card = (page: Page, id: string) => page.locator(`[data-screen-card="${id}"]`)
const screen = (page: Page, id: string) => page.locator(`[data-screen="${id}"]`)

async function openViews(page: Page) {
  await serveDesk(page)
  await openSchema(page)
  await page.keyboard.press('4')
  await expect(lensButton(page, 'views')).toHaveAttribute('aria-pressed', 'true')
  await expect(views(page).locator('[data-screens="router"]')).toBeVisible({ timeout: 60_000 })
}

test('a View is its screens, from the one it opens on, then by clicks', async ({ page }) => {
  await openViews(page)

  // a page, not a canvas: no Index, no Inspector beside it
  await expect(indexRail(page)).toHaveCount(0)
  await expect(inspector(page)).toHaveCount(0)
  await expect(views(page).locator('[data-view-header="overview"]')).toContainText('CRM overview.')

  // the layout is no screen: what it reaches is each screen's it frames
  const cards = views(page).locator('[data-screen-card]')
  await expect(cards).toHaveText([/^Home/, /^Invoices/, /^Tickets/, /^Ticket\b/, /^About/])
  await expect(card(page, '/').getByLabel('Opens here')).toBeVisible()
  await expect(views(page).locator('[data-screens] h2')).toHaveText('5 screens')

  // a card counts what it shows and what it calls, and names the other Domains it reaches
  const invoices = card(page, '/invoices')
  await expect(invoices.locator('[data-screen-count="read"]')).toHaveText('1')
  await expect(invoices.locator('[data-screen-count="call"]')).toHaveText('2')
  await expect(invoices.locator('[data-domain-chip]')).toHaveCount(0)
  const ticket = card(page, '/tickets/$ticketId')
  await expect(ticket.locator('[data-screen-count="query"]')).toHaveText('1')
  await expect(ticket.locator('[data-domain-chip="Kernel"]')).toBeVisible()
  // its parameter is a word of its path, without the code's sigil
  await expect(ticket).toContainText('/tickets/ticketId')

  // a link the reading could not follow is marked on the card that has it
  await expect(ticket.locator('[data-screen-unknown]')).toHaveText('Link target unknown')
  // and said below in a few words, with the screen that writes it and its code; why, on hover
  const unknown = views(page).locator('[data-untold] [data-unknown]')
  await expect(unknown).toHaveText(['Ticket · link target unknown'])
  await expect(unknown.locator('[data-code-open="frontend/src/app.tsx:52"]')).toBeVisible()
  await expect(views(page).locator('[data-untold]')).not.toContainText('computed')
  await unknown.locator('[data-state-chip]').hover()
  await expect(page.getByRole('tooltip')).toHaveText('Where the link leads is computed in code.')
})

test('a screen opened says where it leads, what leads to it, and what it uses by Domain', async ({
  page,
}) => {
  await openViews(page)
  await card(page, '/tickets/$ticketId').click()
  // the screen opened is the address
  await expect
    .poll(() => new URL(page.url()).searchParams.get('select'))
    .toBe(P('/tickets/$ticketId'))

  const opened = screen(page, '/tickets/$ticketId')
  await expect(opened.getByRole('heading', { name: 'Ticket', exact: true })).toBeVisible()
  // its code opens on its route, and no path shows before
  await expect(opened.locator('[data-code-open="frontend/src/app.tsx:41"]').first()).toBeVisible()
  await expect(opened).not.toContainText('frontend/src')

  // where it leads, the link's words on hover; what leads to it: the list, not the layout
  const links = opened.locator('[data-screen-links]')
  await expect(links.locator('[data-goes-to="/tickets"]')).toHaveAttribute(
    'title',
    'by “Back to the tickets”',
  )
  await expect(links.locator('[data-goes-to="/invoices"]')).toHaveText('Invoices')
  await expect(links.locator('[data-from]')).toHaveText(['Tickets'])
  // what it cannot tell of the screen is the screen's own: no name before it
  await expect(links.locator('[data-unknown]')).toHaveText(['Link target unknown'])

  // what it uses: this Domain's first, then the Kernel's, apart
  const groups = opened.locator('[data-on-screen] [data-use-group]')
  await expect(groups).toHaveCount(2)
  const own = opened.locator('[data-use-group="own"]')
  await expect(own).toContainText('Ticket')
  await expect(own).toContainText('ticket · page')
  await expect(own).not.toContainText('crm.ticket.page')
  await expect(own).toContainText('Escalate ticket')
  const kernel = opened.locator('[data-use-group="kernel.astrale.ai"]')
  await expect(kernel.locator('[data-domain-chip="Kernel"]')).toBeVisible()
  await expect(kernel.locator(`[data-use="call:${WHOAMI}"]`)).toContainText('Identity · whoami')

  // a screen opens from where another leads, and the View's screens are one click back
  await links.locator('[data-goes-to="/tickets"]').click()
  await expect(screen(page, '/tickets')).toBeVisible()
  await expect(screen(page, '/tickets').locator('[data-goes-to="/tickets/$ticketId"]')).toHaveText(
    'Ticket',
  )
  await views(page).locator('[data-action="all-screens"]').click()
  await expect(views(page).locator('[data-screens="router"]')).toBeVisible()
  await expect(page).toHaveURL(/[?&]select=view\.overview\b/)
})

test('a use opens on the lens that answers it, and that answer leads back to its screen', async ({
  page,
}) => {
  await openViews(page)
  await card(page, '/invoices').click()
  await screen(page, '/invoices').locator('[data-use-open="function.Invoice.settle"]').click()

  // the function, on Behavior
  await expect(lensButton(page, 'behavior')).toHaveAttribute('aria-pressed', 'true')
  await expect(inspector(page)).toHaveAttribute('data-inspector-lens', 'behavior')
  await expect(page).toHaveURL(/[?&]select=function\.Invoice\.settle\b/)

  // read through Views, it says the View that calls it and on which screen, a way back to it
  await page.keyboard.press('4')
  const reaching = inspector(page).locator('[data-inspector-views-reaching]')
  await expect(reaching).toContainText('overview')
  await expect(reaching).toContainText('calls it')
  const on = reaching.locator('[data-inspector-pages-reaching]')
  await expect(on).toHaveText(/on\s*Invoices/)
  await on.locator(`[data-inspector-link="${P('/invoices')}"]`).click()
  await expect(screen(page, '/invoices')).toBeVisible()
  await expect(inspector(page)).toHaveCount(0)

  // a Class opens on Structure
  await screen(page, '/invoices').locator('[data-use-open="class.Invoice"]').click()
  await expect(lensButton(page, 'structure')).toHaveAttribute('aria-pressed', 'true')
  await expect(inspector(page)).toHaveAttribute('data-inspector-lens', 'structure')
})
