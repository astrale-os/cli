import type { DomainAnatomy, ViewPage, ViewReachRead } from '@shared/contracts/schema'

import { placeOf } from './arrange'
import {
  expect,
  FIXTURE_ID,
  indexRow,
  inspector,
  lensButton,
  openSchema,
  sceneBox,
  sceneCanvas,
  test,
  type Page,
} from './test'

/**
 * Views reads a View page by page. The View is a card, the door; each page its router declares
 * is a card after it, in columns by how many clicks it is from the page the View opens on, with
 * what it reads and what it can do. A link the code writes is an arrow that says its words. A
 * page's panel says where it leads, what leads to it, and what its code reaches — each a way to
 * the function, the Query or the Class it names.
 *
 * The fixture's View has no code, so the server's reading of one is stood in for here: a support
 * desk of five pages under one layout, over the fixture's own functions, Queries and Classes. How
 * pages are read from a frontend's sources is the server's tests'.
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
        calls: [{ key: 'escalateTicket', sites: at(44) }],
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
const pagePanel = (page: Page, id: string) => page.locator(`[data-inspector-page="${P(id)}"]`)

async function openViews(page: Page) {
  await serveDesk(page)
  await openSchema(page)
  await page.keyboard.press('4')
  await expect(lensButton(page, 'views')).toHaveAttribute('aria-pressed', 'true')
  await expect(sceneBox(page, 'view.overview')).toBeVisible({ timeout: 60_000 })
}

test('a View’s pages are cards in columns, by clicks from the page it opens on', async ({
  page,
}) => {
  await openViews(page)

  // the door, the layout beside it, then every page
  await expect(sceneBox(page, 'view.overview')).toContainText('overview')
  await expect(sceneBox(page, P('layout:'))).toContainText('Desk frame')
  await expect(sceneBox(page, P('layout:'))).toContainText('on every page')
  for (const [id, name] of [
    ['/', 'Home'],
    ['/tickets', 'Tickets'],
    ['/tickets/$ticketId', 'Ticket'],
    ['/invoices', 'Invoices'],
    ['/about', 'About'],
  ] as const) {
    await expect(sceneBox(page, P(id))).toContainText(name)
    await expect(indexRow(page, P(id))).toBeVisible()
  }
  await expect(sceneCanvas(page).locator('.scene-band')).toHaveText([
    'View',
    'Opens on',
    'One click away',
    'Two clicks away',
    'No link read leads here',
  ])
  // a column further right is a click further away; pages one click away stand in one column.
  // Read where the layout places each card, from the View's: on screen, cards ease into place.
  const column = async (id: string) => (await placeOf(page, id, 'view.overview')).x
  const [home, tickets, invoices, ticket, about] = await Promise.all(
    [P('/'), P('/tickets'), P('/invoices'), P('/tickets/$ticketId'), P('/about')].map(column),
  )
  expect(home).toBeGreaterThan(0)
  expect(home).toBeLessThan(tickets!)
  expect(tickets).toBe(invoices)
  expect(tickets).toBeLessThan(ticket!)
  expect(ticket).toBeLessThan(about!)

  // a card says what its page reads and what it can do, before the reader zooms in
  const invoicesCard = sceneBox(page, P('/invoices'))
  await expect(invoicesCard.locator('.scene-box-row')).toHaveText([
    /reads\s*Invoice/,
    /Invoice\s*remind · settle/,
  ])
  // a link the reading could not follow is said where it is written
  await expect(sceneBox(page, P('/tickets/$ticketId'))).toContainText('1 link not shown')
})

test('a page’s panel says where it leads, what leads to it and what it reaches', async ({
  page,
}) => {
  await openViews(page)
  await indexRow(page, P('/tickets/$ticketId')).click()
  await expect(sceneBox(page, P('/tickets/$ticketId'))).toHaveAttribute('data-selected', 'true')

  const panel = pagePanel(page, '/tickets/$ticketId')
  await expect(panel.getByRole('heading', { name: 'Ticket', exact: true })).toBeVisible()
  const facts = panel.locator('[data-inspector-page-facts]')
  await expect(facts).toContainText('/tickets/$ticketId')
  await expect(facts).toContainText('takes ticketId')
  // its code opens on its route, and no path shows before
  await expect(facts.locator('[data-code-open="frontend/src/app.tsx:41"]')).toBeVisible()
  await expect(facts).not.toContainText('frontend/src')

  // where it leads, with the words on the link
  const leads = panel.locator('[data-inspector-page-links] [data-page-link]')
  await expect(leads).toHaveCount(1)
  await expect(leads).toContainText('Tickets')
  await expect(leads).toContainText('by “Back to the tickets”')
  // what leads to it: the list, not the layout, which links elsewhere
  await expect(panel.locator('[data-inspector-page-from]')).toContainText('Tickets')
  await expect(panel.locator('[data-inspector-page-from]')).not.toContainText('Desk frame')
  // what its code reaches, and what the reading could not follow
  await expect(panel.locator('[data-inspector-view-calls]')).toContainText('escalateTicket')
  await expect(panel.locator('[data-inspector-view-uses]')).toContainText('ticket · page')
  await expect(panel.locator('[data-inspector-view-uses]')).not.toContainText('crm.ticket.page')
  await expect(panel).toContainText('links to a page the code computes')

  // the page it leads to opens from its name
  await leads.locator(`[data-inspector-link="${P('/tickets')}"]`).click()
  await expect(sceneBox(page, P('/tickets'))).toHaveAttribute('data-selected', 'true')
  await expect(pagePanel(page, '/tickets')).toBeVisible()
  await expect(pagePanel(page, '/tickets').locator('[data-inspector-page-links]')).toContainText(
    'Ticket',
  )
})

test('a function says which pages call it; the View lists its pages; a layout what it frames', async ({
  page,
}) => {
  await openViews(page)
  await indexRow(page, P('/invoices')).click()
  const panel = pagePanel(page, '/invoices')
  await panel
    .locator('[data-inspector-view-calls] [data-inspector-link="function.Invoice.settle"]')
    .click()

  // the function, read through this lens: the View that calls it, and on which page
  const reaching = inspector(page).locator('[data-inspector-views-reaching]')
  await expect(reaching).toContainText('overview')
  await expect(reaching).toContainText('calls it')
  const on = reaching.locator('[data-inspector-pages-reaching]')
  await expect(on).toHaveText(/on\s*Invoices/)
  await on.locator(`[data-inspector-link="${P('/invoices')}"]`).click()
  await expect(sceneBox(page, P('/invoices'))).toHaveAttribute('data-selected', 'true')

  // the View's own page lists its pages, read from its router, without saying how
  await indexRow(page, 'view.overview').click()
  const view = page.locator('[data-inspector-view="overview"]')
  const pages = view.locator('[data-inspector-view-pages]')
  await expect(pages).toHaveAttribute('data-inspector-view-pages', 'tanstack-file')
  for (const name of ['Desk frame', 'Home', 'About', 'Invoices', 'Tickets', 'Ticket'])
    await expect(pages).toContainText(name)

  // a layout says what it frames, and that what it reaches is reached on each page
  await pages.locator(`[data-inspector-link="${P('layout:')}"]`).click()
  const layout = pagePanel(page, 'layout:')
  await expect(layout.locator('[data-inspector-page-facts]')).toContainText('Every page')
  await expect(layout.locator('[data-inspector-page-links]')).toContainText('by “Tickets”')
})
