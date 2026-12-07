import { defineProvider } from '@astrale-os/sdk/integration'
import { secret, variable } from '@astrale-os/sdk/runtime'

import { Ledger } from '../integrations/ledger.js'

/** Acme Ledger, the fictional accounting service the demo books every Payment into. */
export const AcmeLedger = defineProvider(Ledger, { id: 'acme-ledger', name: 'Acme Ledger' })

/** It books nothing: the fixture is read, never deployed. */
export const acmeLedger = defineProvider(AcmeLedger, { record: async () => {} })

/** What Acme Ledger needs of each Environment: its API token, and where it answers. */
export const acmeLedgerEnvironment = {
  ACME_LEDGER_TOKEN: secret({ provider: 'ledger' }),
  ACME_LEDGER_URL: variable({ provider: 'ledger', default: 'https://ledger.acme.example' }),
} as const
