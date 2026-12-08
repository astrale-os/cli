import {
  edgeClass,
  method,
  nodeClass,
  onSchedule,
  output,
  policy,
  property,
  schema,
  stateProperty,
  valueSchema,
} from '@astrale-os/sdk/schema'
import { stateMachine } from '@astrale-os/sdk/state'

import { PaymentProcessor, Payout } from '../external.js'
import { icons } from '../icons.js'
import { Company } from '../people/index.js'
import { Quote } from '../sales/index.js'
import { Document } from '../shared/index.js'
import { boolean, number, string } from '../values.js'

export const mayManageInvoice = policy({
  description: 'The caller is the account this invoice is billed to.',
  match: ({ edge, subject, object }) =>
    edge({ source: object, class: () => BilledTo, target: subject }),
})

export const Invoice = nodeClass({
  policies: { read: true },
  description: 'A demand for payment issued to a customer.',
  icon: icons.invoice,
  extends: [Document],
  properties: {
    total: number,
    paid: property(boolean, { required: false }),
    // the invoice as sent: a file, never an object of its size and media type
    attachment: property(
      schema.values.blob({
        maxBytes: 10 * 1024 * 1024,
        mediaTypes: ['application/pdf', 'image/png'],
      }),
      { required: false },
    ),
  },
  methods: {
    settle: method({
      abstract: true,
      description: 'Record a payment against this invoice.',
      auth: 'authorized',
      input: valueSchema<{ amount: number; note?: string }>()({
        type: 'object',
        properties: { amount: { type: 'number' }, note: { type: 'string' } },
        required: ['amount'],
      }),
      output: boolean,
      policy: ({ check, self }) => check(mayManageInvoice, self),
    }),
    remind: method({
      description: 'Send the customer a reminder.',
      auth: 'authorized',
      policy: true,
      input: valueSchema<{ channel: 'email' | 'sms' }>()({
        type: 'object',
        properties: { channel: { type: 'string', enum: ['email', 'sms'] } },
        required: ['channel'],
      }),
      output: valueSchema<{ sentAt: string; channel: string }>()({
        type: 'object',
        properties: { sentAt: { type: 'string' }, channel: { type: 'string' } },
        required: ['sentAt', 'channel'],
      }),
    }),
    // A static Method that two schedules start: on weekday mornings in Paris by email, and on the
    // 1st of each month by text message.
    remindOverdue: method({
      description: 'Remind every customer whose invoice is overdue.',
      static: true,
      auth: 'authorized',
      policy: false,
      input: valueSchema<{ channel: 'email' | 'sms' }>()({
        type: 'object',
        properties: { channel: { type: 'string', enum: ['email', 'sms'] } },
        required: ['channel'],
      }),
      output: number,
      execution: { durable: true },
      trigger: [
        onSchedule({
          name: 'weekdays',
          cron: '0 7 * * 1-5',
          timezone: 'Europe/Paris',
          input: { channel: 'email' },
          maxDelay: 600,
        }),
        onSchedule({ name: 'monthly', cron: '0 0 1 * *', input: { channel: 'sms' } }),
      ],
    }),
    search: method({
      description: 'Find invoices by reference.',
      static: true,
      auth: 'anonymous',
      input: valueSchema<{ query: string; limit?: number }>()({
        type: 'object',
        properties: { query: { type: 'string' }, limit: { type: 'number' } },
        required: ['query'],
      }),
      output: output.stream(
        valueSchema<{ reference: string; total: number }>()({
          type: 'object',
          properties: { reference: { type: 'string' }, total: { type: 'number' } },
          required: ['reference', 'total'],
        }),
      ),
    }),
  },
})

export const Payment = nodeClass({
  policies: { read: true },
  description: 'Money received against an invoice.',
  icon: icons.payment,
  properties: { amount: number, method: string },
})

/** Two named inputs read together: the payment settles the invoice, billed to the caller. */
export const maySettleWith = policy({
  description: 'The payment settles this invoice, and the invoice is billed to the caller.',
  input: { invoice: Invoice, payment: Payment },
  match: ({ allOf, edge, input, subject }) =>
    allOf(
      edge({ source: input.invoice, class: () => SettledBy, target: input.payment }),
      edge({ source: input.invoice, class: () => BilledTo, target: subject }),
    ),
})

/** A subscription's life: a trial converts or lapses; a running one pauses, resumes or ends. */
export const subscriptionLifecycle = stateMachine({
  initial: 'trial',
  transitions: {
    trial: { convert: 'active', lapse: 'cancelled' },
    active: { pause: 'paused', cancel: 'cancelled' },
    paused: { resume: 'active', cancel: 'cancelled' },
    cancelled: {},
  },
})

/** Only the account a subscription is for reads it. */
export const mayReadSubscription = policy({
  description: 'The caller is the account subscribed.',
  match: ({ edge, subject, object }) =>
    edge({ source: subject, class: () => SubscribedTo, target: object }),
})

export const Subscription = nodeClass({
  policies: { read: () => mayReadSubscription, traverse: () => mayReadSubscription },
  description: 'A recurring customer commitment.',
  icon: icons.subscription,
  properties: { plan: string, monthly: number, status: stateProperty(subscriptionLifecycle) },
})

export const BilledTo = edgeClass.directed({
  policies: { read: true },
  source: { as: 'invoice', accepts: [Invoice], outgoing: '1' },
  target: { as: 'customer', accepts: [Company], incoming: '0..*' },
})

export const IssuedFrom = edgeClass.directed({
  policies: { read: true },
  source: { as: 'invoice', accepts: [Invoice], outgoing: '0..1' },
  target: { as: 'quote', accepts: [Quote], incoming: '0..1' },
})

export const SettledBy = edgeClass.directed({
  policies: { read: true },
  source: { as: 'invoice', accepts: [Invoice], outgoing: '0..*' },
  target: { as: 'payment', accepts: [Payment], incoming: '1' },
})

export const SubscribedTo = edgeClass.directed({
  policies: { read: true },
  source: { as: 'customer', accepts: [Company], outgoing: '0..*' },
  target: { as: 'subscription', accepts: [Subscription], incoming: '0..*' },
})

export const ProcessedBy = edgeClass.directed({
  policies: { read: true },
  source: { as: 'payment', accepts: [Payment], outgoing: '0..1' },
  target: { as: 'processor', accepts: [PaymentProcessor], incoming: '0..*' },
})

export const PaidOutBy = edgeClass.directed({
  policies: { read: true },
  source: { as: 'payment', accepts: [Payment], outgoing: '0..1' },
  target: { as: 'payout', accepts: [Payout], incoming: '0..*' },
})
