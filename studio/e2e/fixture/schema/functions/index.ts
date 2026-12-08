import { func, onSchedule, output, path, valueSchema } from '@astrale-os/sdk/schema'
import { z } from 'zod'

import { Invoice, maySettleWith, Payment } from '../billing/index.js'
import { Ticket } from '../support/index.js'
import { boolean, string } from '../values.js'

/** A domain callable with no receiver, working on one Invoice. */
export const reconcileInvoice = func({
  description: 'Reconcile one invoice against the payments recorded for it.',
  auth: 'authenticated',
  input: z.object({ invoice: path(Invoice) }),
  output: boolean,
})

/** A second bound Function, so the overview groups by more than one Class. */
export const escalateTicket = func({
  description: 'Raise one support ticket to the on-call team.',
  auth: 'authenticated',
  input: z.object({ ticket: path(Ticket), reason: z.string() }),
  output: boolean,
})

/** A Function whose Policy reads two of its inputs together: a payment and the invoice it settles. */
export const applyPayment = func({
  description: 'Apply one recorded payment to the invoice it settles.',
  auth: 'authorized',
  input: z.object({ invoice: path(Invoice), payment: path(Payment) }),
  output: boolean,
  policy: ({ check, input }) =>
    check(maySettleWith, { invoice: input.invoice, payment: input.payment }),
})

/** A Function that names no Class at all — the standalone case. */
export const exportLedger = func({
  description: 'Stream the ledger for an accounting period.',
  auth: 'anonymous',
  input: valueSchema<{ period: string }>()({
    type: 'object',
    properties: { period: { type: 'string' } },
    required: ['period'],
  }),
  output: output.stream(string),
})

/** A Function that one schedule starts every quarter hour, even while its last run is open. */
export const syncPayments = func({
  description: 'Pull the payments the processor recorded since the last sync.',
  auth: 'authorized',
  policy: false,
  input: z.object({}),
  output: boolean,
  execution: { durable: true },
  trigger: onSchedule({ cron: '*/15 * * * *', overlap: 'allow' }),
})

/** A Function that one schedule starts every third hour from 08:00 to 20:00, in Paris. */
export const checkDisputes = func({
  description: 'Look for payments the processor reports as disputed.',
  auth: 'authorized',
  policy: false,
  input: z.object({}),
  output: boolean,
  execution: { durable: true },
  trigger: onSchedule({ cron: '0 8-20/3 * * *', timezone: 'Europe/Paris' }),
})
