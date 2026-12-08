import { defineProvider } from '@astrale-os/sdk/integration'

import { Archive } from '../integrations/archive.js'

/** Vault Box's mark: a white strongbox on its violet tile, in colours of its own. */
const VAULT_BOX_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#7C3AED"/><rect x="5.5" y="6.5" width="13" height="11" rx="1.5" fill="#fff"/><circle cx="12" cy="12" r="2.25" fill="none" stroke="#7C3AED" stroke-width="1.5"/></svg>'

/** A fictional archive close at hand: each reconciled Invoice is read back at once. */
export const VaultBox = defineProvider(Archive, {
  id: 'vault-box',
  name: 'Vault Box',
  icon: VAULT_BOX_ICON,
})

/** A fictional archive that keeps each reconciled Invoice for less, slower to read. */
export const ColdShelf = defineProvider(Archive, { id: 'cold-shelf', name: 'Cold Shelf' })

/** They keep nothing: the fixture is read, never deployed. */
export const vaultBox = defineProvider(VaultBox, { keep: async () => {} })
export const coldShelf = defineProvider(ColdShelf, { keep: async () => {} })

/** The archive a build keeps Invoices in: Cold Shelf where it asks for it, Vault Box otherwise. */
export const coldArchive = process.env.STUDIO_DEMO_ARCHIVE === 'cold-shelf'
