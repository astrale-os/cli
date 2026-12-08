import { createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { createRoot } from 'react-dom/client'

import { Desk } from './desk.js'
import { Account, Accounts } from './screens/accounts.js'
import { Billing, Invoice, Invoices } from './screens/billing.js'
import { Overview } from './screens/overview.js'
import { Settings } from './screens/settings.js'
import { NewTicket, Ticket, Tickets } from './screens/tickets.js'

// The CRM desk: its menu frames every screen; billing has a frame of its own.
const deskRoute = createRootRoute({ component: Desk })
const overviewRoute = createRoute({
  getParentRoute: () => deskRoute,
  path: '/',
  component: () => <Overview payout="payout" />,
})
const accountsRoute = createRoute({
  getParentRoute: () => deskRoute,
  path: '/accounts',
  component: Accounts,
})
const accountRoute = createRoute({
  getParentRoute: () => deskRoute,
  path: '/accounts/$accountId',
  component: Account,
})
const ticketsRoute = createRoute({
  getParentRoute: () => deskRoute,
  path: '/tickets',
  component: Tickets,
})
const newTicketRoute = createRoute({
  getParentRoute: () => deskRoute,
  path: '/tickets/new',
  component: NewTicket,
})
const ticketRoute = createRoute({
  getParentRoute: () => deskRoute,
  path: '/tickets/$ticketId',
  component: Ticket,
})
const billingRoute = createRoute({
  getParentRoute: () => deskRoute,
  id: 'billing',
  component: Billing,
})
const invoicesRoute = createRoute({
  getParentRoute: () => billingRoute,
  path: '/billing/invoices',
  component: Invoices,
})
const invoiceRoute = createRoute({
  getParentRoute: () => billingRoute,
  path: '/billing/invoices/$invoiceId',
  component: Invoice,
})
const settingsRoute = createRoute({
  getParentRoute: () => deskRoute,
  path: '/settings',
  component: Settings,
})

const router = createRouter({
  routeTree: deskRoute.addChildren([
    overviewRoute,
    accountsRoute,
    accountRoute,
    ticketsRoute,
    newTicketRoute,
    ticketRoute,
    billingRoute.addChildren([invoicesRoute, invoiceRoute]),
    settingsRoute,
  ]),
})

createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />)
