import { defineAction } from '@astrale-os/sdk/action'
import { z } from 'zod'

import { reconcileInvoice, settleInvoice } from '../mutations/invoice.js'

/** What settling refuses, in its caller's words. */
const refusals = {
  errors: {
    NOT_POSITIVE: {
      family: 'VALIDATION_ERROR',
      message: 'A payment settles a positive amount.',
      details: z.object({}),
    },
  },
} as const

/** Settle: record the Payment in the ledger, then in the graph, with the caller's rights. */
export const settle = defineAction()('Invoice.settle', refusals, async (context) => {
  if (context.input.amount <= 0) throw context.error('NOT_POSITIVE', {})
  await context.integrations.ledger.record({ invoice: context.self, amount: context.input.amount })
  const payment = { invoice: context.self, amount: context.input.amount }
  return context.mutate(settleInvoice, payment, { as: 'caller' })
})

/** Reconcile: the Invoice is paid when its Payments cover its total, with the Domain's rights. */
export const reconcile = defineAction()('reconcileInvoice', async (context) => {
  const paid = { invoice: context.input.invoice, paid: true }
  await context.integrations.mail.send({ invoice: context.input.invoice })
  await context.integrations.archive.keep({ invoice: context.input.invoice })
  return context.mutate(reconcileInvoice, paid, { as: 'executor' })
})
