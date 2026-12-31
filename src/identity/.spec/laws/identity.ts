import { defineLaw } from '@astrale-os/spec/authoring'

export const CLI_IDENTITY_REGISTRY_TRANSITIONS = defineLaw({
  id: 'CLI-IDENTITY-REGISTRY-TRANSITIONS',
  statement:
    'Create, selection, registration, mode change, and non-default deletion preserve one locked registry and isolated subject keypair; deleting the selected identity is rejected unchanged.',
  tests: [{ file: '__tests__/registry.test.ts', id: 'TEST-CLI-IDENTITY-REGISTRY-JOURNEY' }],
})

export const CLI_IDENTITY_REFUSALS_TYPED = defineLaw({
  id: 'CLI-IDENTITY-REFUSALS-TYPED',
  statement:
    'WHEN a command names an identity the registry does not hold, the CLI MUST refuse it with NO_IDENTITY naming that identity; a name the registry already holds, deletion of the default identity, and export of an IdP identity MUST be refused with their own codes. Each refusal exits 1 and leaves the registry unchanged.',
  tests: [{ file: '__tests__/refusals.test.ts', id: 'TEST-CLI-IDENTITY-REFUSALS-TYPED' }],
})

export const CLI_IDENTITY_ACCOUNT_KEPT = defineLaw({
  id: 'CLI-IDENTITY-ACCOUNT-KEPT',
  statement:
    'An identity name keeps the IdP account it holds: a sign-in by another account is refused with IDENTITY_ACCOUNT_CONFLICT, leaving the registry and the session unchanged, unless replacement is requested. Adding an account or signing in again leaves an existing default identity unchanged unless its selection is requested.',
  tests: [{ file: '__tests__/accounts.test.ts', id: 'TEST-CLI-IDENTITY-ACCOUNT-KEPT' }],
})

export const CLI_IDENTITY_TRANSFER_ADMITTED = defineLaw({
  id: 'CLI-IDENTITY-TRANSFER-ADMITTED',
  statement:
    'Malformed, unsupported-version, or cryptographically mismatched transfer content is rejected before either key files or registry state changes.',
  tests: [{ file: '__tests__/transfer.test.ts', id: 'TEST-CLI-IDENTITY-TRANSFER-REJECTS' }],
})

export const CLI_IDENTITY_TRANSFER_ROUNDTRIP = defineLaw({
  id: 'CLI-IDENTITY-TRANSFER-ROUNDTRIP',
  statement:
    'WHEN an identity is transferred, the CLI MUST admit only V1 or V2 plaintext or compact-JWE envelopes, reject unversioned exports, write V2, and publish explicit exports atomically with mode 0600.',
  tests: [
    { file: '__tests__/transfer.test.ts', id: 'TEST-CLI-IDENTITY-TRANSFER-ROUNDTRIP' },
    { file: '__tests__/transfer.test.ts', id: 'TEST-CLI-IDENTITY-EXPORT-PRIVATE' },
  ],
})

export const CLI_IDENTITY_TRANSFER_REGISTRATIONS = defineLaw({
  id: 'CLI-IDENTITY-TRANSFER-REGISTRATIONS',
  statement:
    'An export carries every Kernel registration of the key identity, plaintext or encrypted, and import restores exactly those registrations; a V1 envelope imports with none, and export refuses registry content its import would reject.',
  tests: [{ file: '__tests__/transfer.test.ts', id: 'TEST-CLI-IDENTITY-TRANSFER-REGISTRATIONS' }],
})

export const CLI_IDENTITY_IMPORT_ORDERED = defineLaw({
  id: 'CLI-IDENTITY-IMPORT-ORDERED',
  statement:
    'Import checks name and identity-source conflicts under the registry lock before replacing keys, then publishes the registry only after the admitted pair is durable.',
  tests: [{ file: '__tests__/transfer.test.ts', id: 'TEST-CLI-IDENTITY-IMPORT-ORDERED' }],
})

export const CLI_IDENTITY_REGISTRATION_AUTHORITY = defineLaw({
  id: 'CLI-IDENTITY-REGISTRATION-AUTHORITY',
  statement:
    'Identity registration binds a primary self credential and an existing Node to the selected Kernel without creating business state; direct submission uses caller authority, while optional Domain-mediated submission sends the same Register request to the named callable and persists only the selected Node and expected Authentication from its admitted result.',
  tests: [
    {
      file: '__tests__/registration.test.ts',
      id: 'TEST-CLI-IDENTITY-REGISTER-DOMAIN-MEDIATED',
    },
  ],
})
