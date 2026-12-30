import type { Authentication, RegisterRequest } from '@astrale-os/sdk/auth'
import type { Call } from '@astrale-os/sdk/client'
import type { NodeId } from '@astrale-os/sdk/graph/node'
import type { JWK } from 'jose'

import type {
  RootIdentityClassicRecipient,
  RootIdentityHybridRecipient,
  RootIdentityTransfer,
} from '../../admin/instance/.spec/api.js'
import type {
  Identity,
  IdentityMode,
  IdentityProfile,
  IdentityStore,
  IdentityStoreOptions,
  Registration,
} from '../../state/.spec/api.js'

export type { Identity, IdentityProfile, IdentityStore } from '../../state/.spec/api.js'

/** Filesystem coordinates used only by explicit identity transfer operations. */
interface IdentityFileOptions {
  readonly state?: IdentityStoreOptions
  readonly keysDir?: string
}

/**
 * The admitted key-identity transfer envelope: V2, or a V1 envelope read as V2 with no
 * registrations. Export writes V2.
 */
export interface IdentityExport {
  readonly version: 2
  readonly subject: string
  readonly mode: IdentityMode
  readonly kid?: string
  readonly issuer?: string
  /** The `(iss, sub)` each Kernel registered for this key, keyed by that Kernel's issuer. */
  readonly registrations: Readonly<Record<string, Registration>>
  readonly privateJwk: JWK
  readonly publicJwk: JWK
}

export interface IdentityImportOptions extends IdentityFileOptions {
  readonly name?: string
  readonly issuer?: string
  readonly replace?: boolean
}

/** An admitted registration response identifies the selected existing Node. */
export interface IdentityRegistrationResult {
  readonly iss: string
  readonly sub: string
  readonly nodeId: string
}

interface IdentityRegistrationSubmission {
  readonly request: RegisterRequest
  readonly nodeId: NodeId
  readonly expectedAuthentication: Authentication
  readonly via?: string
  readonly direct: {
    register(request: RegisterRequest): Promise<unknown>
  }
  readonly callable: {
    call(call: Call): Promise<unknown>
  }
}

/**
 * Submit one prepared request either directly or through its explicit Domain authority owner, and
 * admit only the selected existing Node; remote callables remain untrusted input.
 */
export function submitIdentityRegistration(
  input: IdentityRegistrationSubmission,
): Promise<IdentityRegistrationResult>

export function readIdentities(): Promise<IdentityStore>

/** The identity `store` holds under `name`; an Object.prototype member name is an ordinary name. */
export function findIdentity(store: IdentityStore, name: string): Identity | undefined

/** The identity `store` holds under `name`; an unknown name is refused with NO_IDENTITY. */
export function identityIn(store: IdentityStore, name: string): Identity

export function createIdentity(
  name: string,
  options?: {
    readonly subject?: string
    readonly mode?: IdentityMode
    readonly issuer?: string
    readonly kid?: string
  },
): Promise<Identity>

export function deleteIdentity(name: string): Promise<void>
export function setDefault(name: string): Promise<void>
export function getDefault(): Promise<Identity & { readonly name: string }>
export function getIdentity(name: string): Promise<Identity>

/** The name an identity name or a signed-in account's email designates; refused when ambiguous. */
export function resolveIdentityName(nameOrEmail: string): Promise<string>

/** Whether `identity` holds the account `(issuer, subject)`. */
export function holdsAccount(
  identity: Identity | undefined,
  account: { readonly issuer: string; readonly subject: string },
): boolean

/**
 * Record a sign-in as the IdP identity `name`, with the profile that sign-in asserted. A name that
 * holds another account is refused unless `replace`. Without `use`, a new name becomes the default
 * and a name already here leaves the default as it is.
 */
export function upsertIdpIdentity(
  name: string,
  options: {
    readonly subject: string
    readonly idp: string
    readonly issuer: string
    readonly audience?: string
    readonly profile?: IdentityProfile
    readonly use?: boolean
    readonly replace?: boolean
  },
): Promise<Identity>

/**
 * Fold the profile an IdP asserted at a session refresh into the identity `name` while it still
 * holds that account; unasserted members keep their value, and an unchanged profile writes nothing.
 */
export function refreshIdentityProfile(
  name: string,
  account: { readonly issuer: string; readonly subject: string },
  asserted: IdentityProfile,
): Promise<void>

export function setRegistration(
  name: string,
  kernelIssuer: string,
  registration: Registration,
): Promise<void>

export function setIdentityMode(name: string, mode: IdentityMode): Promise<void>

/** Detect the retained compact-JWE representation without decoding it. */
export function isEncryptedIdentityExport(raw: string): boolean

/** Decode V1 or V2 plaintext or compact-JWE content into one admitted envelope. */
export function decodeIdentityExport(raw: string, passphrase?: string): Promise<IdentityExport>

/** Encode one admitted envelope as plaintext JSON or compact JWE. */
export function encodeIdentityExport(envelope: IdentityExport, passphrase?: string): Promise<string>

/** Read and prove one key-backed identity's transferable envelope, with its registrations. */
export function exportIdentity(name: string, options?: IdentityFileOptions): Promise<IdentityExport>

/**
 * Import one admitted envelope, restoring its registrations exactly, after checking registry
 * conflicts but before publishing registry state.
 */
export function importIdentity(
  envelope: IdentityExport,
  options?: IdentityImportOptions,
): Promise<Identity>

/** Atomically publish one explicit private export file with mode 0600. */
export function writeIdentityExport(path: string, content: string): Promise<void>

/** Version 1 recipient context: one ephemeral P-256 key. */
export interface RootIdentityClassicRecipientContext {
  readonly recipient: RootIdentityClassicRecipient
  readonly privateKey: CryptoKey
}

/** Version 2 recipient context: ephemeral X25519 + ML-KEM-1024 keys. */
export interface RootIdentityHybridRecipientContext {
  readonly recipient: RootIdentityHybridRecipient
  readonly privateKey: { readonly x25519: CryptoKey; readonly mlkem: CryptoKey }
}

/** One-use recipient of an Instance root transfer; its private half never leaves this process. */
export type RootIdentityRecipientContext =
  | RootIdentityClassicRecipientContext
  | RootIdentityHybridRecipientContext

export type RootIdentityTransferFormat = 'hybrid' | 'classic'

/** The exact Admin request and Instance a root transfer must be bound to. */
export interface RootIdentityTransferScope {
  readonly instance: string
  readonly issuer: string
  readonly requestId: string
  readonly recipientThumbprint: string
  readonly subject: string
}

/** Hybrid (version 2) by default where the runtime supports ML-KEM-1024, else classic. */
export function createRootIdentityRecipient(
  format?: RootIdentityTransferFormat,
): Promise<RootIdentityRecipientContext>

export function isHybridRecipient(
  context: RootIdentityRecipientContext,
): context is RootIdentityHybridRecipientContext

/** Decrypt and bind a Host-sealed export to the exact Admin request and Instance. */
export function decodeRootIdentityTransfer(
  transfer: RootIdentityTransfer,
  recipient: RootIdentityRecipientContext,
  scope: RootIdentityTransferScope,
): Promise<IdentityExport>
