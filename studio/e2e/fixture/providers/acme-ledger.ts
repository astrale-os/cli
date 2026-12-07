import { defineProvider } from '@astrale-os/sdk/integration'

import { Ledger } from '../integrations/ledger.js'

/** Acme Ledger, the fictional accounting service the demo books every Payment into. */
export const AcmeLedger = defineProvider(Ledger, { id: 'acme-ledger', name: 'Acme Ledger' })

/** It books nothing: the fixture is read, never deployed. */
export const acmeLedger = defineProvider(AcmeLedger, { record: async () => {} })
