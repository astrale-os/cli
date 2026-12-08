import { defineRuntime, secret, variable } from '@astrale-os/sdk/runtime'

import type { StudioE2ESchema } from './schema/index.js'

import { reconcile, settle } from './actions/invoice.js'
import { Ledger } from './integrations/ledger.js'
import { Mail } from './integrations/mail.js'
import { acmeLedger, AcmeLedger, acmeLedgerEnvironment } from './providers/acme-ledger.js'
import { pigeonPost, PigeonPost } from './providers/pigeon-post.js'

// Read statically by Studio (Behavior lens); it is never deployed.
export const runtime = defineRuntime<StudioE2ESchema>()({
  integrations: { ledger: Ledger, mail: Mail },
  providers: { ledger: AcmeLedger, mail: PigeonPost },
  environment: {
    ...acmeLedgerEnvironment,
    SUPPORT_EMAIL: variable(),
    AUDIT_SIGNING_KEY: secret({ optional: true }),
  },
  initialize: () => ({ providers: { ledger: acmeLedger, mail: pigeonPost } }),
  functions: [settle, reconcile],
})

export default runtime
