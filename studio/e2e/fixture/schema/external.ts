import { defineSchema, method, nodeClass, valueSchema } from '@astrale-os/sdk/schema'

import { icons } from './icons.js'
import { boolean, string } from './values.js'

export const PaymentProcessor = nodeClass({
  policies: { read: true },
  description: 'An external provider that processes customer payments.',
  icon: icons.payment,
  properties: { name: string },
})

/**
 * What Crm's Acme Ledger Provider and its View call of Payments: made anew for each Schema that
 * declares a Payout, the registry's stages of Payments as well (`e2e/registry-adapter.ts`).
 */
export const payoutMethods = () => ({
  schedule: method({
    description: 'Schedule the payout of settled funds.',
    static: true,
    auth: 'authenticated',
    input: valueSchema<{ amount: number }>()({
      type: 'object',
      properties: { amount: { type: 'number' } },
      required: ['amount'],
    }),
    output: boolean,
  }),
  release: method({
    description: 'Send the payout to the merchant now.',
    auth: 'authenticated',
    input: valueSchema<Record<string, never>>()({ type: 'object', properties: {} }),
    output: boolean,
  }),
})

/** A second Class of the same Domain, so its Classes are drawn together in its frame. */
export const Payout = nodeClass({
  policies: { read: true },
  description: 'A transfer of settled funds to the merchant.',
  icon: icons.payment,
  properties: { reference: string },
  methods: payoutMethods(),
})

export const PaymentsSchema = defineSchema('payments.studio-demo.astrale.ai', {
  name: 'Test Domain',
  classes: { PaymentProcessor, Payout },
})
