import { reference } from '@astrale-os/sdk/client/session'
import { defineProvider } from '@astrale-os/sdk/integration'
import { secret, variable } from '@astrale-os/sdk/runtime'
import { schema } from '@astrale-os/sdk/schema'

import type { PaymentsSchema } from '../schema/external.js'

import { Ledger } from '../integrations/ledger.js'

/** Acme Ledger, the fictional accounting service the demo books every Payment into. */
export const AcmeLedger = defineProvider(Ledger, { id: 'acme-ledger', name: 'Acme Ledger' })

/** The Payments Domain, as the Runtime's `initialize` hands it over. */
type Payments = ReturnType<typeof schema.resolve<typeof PaymentsSchema>>

/**
 * It books nothing, since the fixture is read, never deployed; once booked, a payment's funds are
 * scheduled for payout by Payments, the Domain Crm depends on.
 */
export function createAcmeLedger(payments: Payments) {
  const schedule = reference(payments, payments.classes.Payout.static.methods.schedule)
  return defineProvider(AcmeLedger, {
    record: async ({ amount }, execution) => {
      await execution.invoke?.(schedule, { amount })
    },
  })
}

/** What Acme Ledger needs of each Environment: its API token, and where it answers. */
export const acmeLedgerEnvironment = {
  ACME_LEDGER_TOKEN: secret({ provider: 'ledger' }),
  ACME_LEDGER_URL: variable({ provider: 'ledger', default: 'https://ledger.acme.example' }),
} as const
