import type { NodeId } from '@astrale-os/sdk/graph/node'

import { defineQuery } from '@astrale-os/sdk/query'

import type { StudioE2ESchema } from '../schema/index.js'

/** The invoices still to collect. */
export const unpaidInvoices = defineQuery<StudioE2ESchema>()('crm.invoice.unpaid', {
  build: (_: undefined, { Invoice }) =>
    Invoice.where((invoice) => invoice.paid.is(false)).all({ max: 200 }),
})

/** One invoice as its page shows it, with the payments that settle it. */
export const invoicePage = defineQuery<StudioE2ESchema>()('crm.invoice.page', {
  build: (invoice: NodeId, { Invoice, SettledBy }) =>
    Invoice.with((one) => ({
      payments: one.via(SettledBy, { direction: 'outgoing' }).all({ max: 50 }),
    })).find(invoice),
})
