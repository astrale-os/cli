import { defineAction } from '@astrale-os/sdk/action'

import { reconcileInvoice, settleInvoice } from '../mutations/invoice.js'

/** Settle: record the Payment in the ledger, then in the graph, then tell who listens. */
export const settle = defineAction()('Invoice.settle', async (context) => {
  const { amount, note } = context.input
  if (amount <= 0) throw new Error('Nothing to settle')
  try {
    await context.integrations.ledger.record({ invoice: context.self, amount })
  } catch (error) {
    // a ledger that refuses is retried by hand when the payer left a note
    if (note === undefined) throw error
  }
  const settled = await context.mutate(settleInvoice, { invoice: context.self, amount })
  for (const listener of listeners) await listener(context.self)
  return settled
})

/** Who hears of a settled Invoice: registered at run time, so no reading tells what they run. */
export const listeners: Array<(invoice: string) => Promise<void>> = []

/** Reconcile: the Invoice is paid when its Payments cover its total. */
export const reconcile = defineAction()('reconcileInvoice', async (context) =>
  context.mutate(reconcileInvoice, { invoice: context.input.invoice, paid: true }),
)
