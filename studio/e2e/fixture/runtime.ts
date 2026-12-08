import { defineRuntime, secret, variable } from '@astrale-os/sdk/runtime'

import type { StudioE2ESchema } from './schema/index.js'

import { reconcile, settle } from './actions/invoice.js'
import { Archive } from './integrations/archive.js'
import { Ledger } from './integrations/ledger.js'
import { Mail } from './integrations/mail.js'
import { AcmeLedger, acmeLedgerEnvironment, createAcmeLedger } from './providers/acme-ledger.js'
import { coldArchive, ColdShelf, coldShelf, VaultBox, vaultBox } from './providers/archives.js'
import { pigeonPost, PigeonPost } from './providers/pigeon-post.js'

// Read statically by Studio (Behavior lens); it is never deployed.
export const runtime = defineRuntime<StudioE2ESchema>()({
  integrations: { ledger: Ledger, mail: Mail, archive: Archive },
  // the archive is picked when the build runs: either one may back it
  providers: { ledger: AcmeLedger, mail: PigeonPost, archive: coldArchive ? ColdShelf : VaultBox },
  environment: {
    ...acmeLedgerEnvironment,
    SUPPORT_EMAIL: variable(),
    AUDIT_SIGNING_KEY: secret({ optional: true }),
  },
  initialize: (_, { domain }) => ({
    providers: {
      ledger: createAcmeLedger(domain.dependencies.payments),
      mail: pigeonPost,
      archive: coldArchive ? coldShelf : vaultBox,
    },
  }),
  functions: [settle, reconcile],
})

export default runtime
