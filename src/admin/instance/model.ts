import { AstraleError } from '../../errors'
import { domainOf, parseInstanceAddress, sameHost } from '../../lib/instance/address'

/** CLI-stable projection of one caller-visible Admin Instance. */
export type InstanceState = 'provisioning' | 'ready' | 'deleting' | 'failed' | 'deleted'

export interface InstanceInfo {
  readonly fleetId?: string
  readonly id: string
  readonly slug: string
  readonly operationId?: string
  readonly url: string
  readonly issuer?: string
  readonly hostId?: string
  readonly region?: string
  /** The release its Host runs. */
  readonly release?: string
  readonly state: InstanceState
  readonly phase?: string
  readonly error?: string | null
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly organizationId?: string
}

/** Version 1 recipient: one ephemeral P-256 key (ECDH-ES+A256KW). Read for compatibility. */
export interface RootIdentityClassicRecipient {
  readonly kty: 'EC'
  readonly crv: 'P-256'
  readonly x: string
  readonly y: string
  readonly kid: string
}

/** Version 2 recipient: ephemeral X25519 + ML-KEM-1024 keys (see `keys/hybrid-kem.ts`). */
export interface RootIdentityHybridRecipient {
  readonly alg: 'X25519+ML-KEM-1024'
  readonly x25519: { readonly kty: 'OKP'; readonly crv: 'X25519'; readonly x: string }
  readonly mlkem: { readonly kty: 'AKP'; readonly alg: 'ML-KEM-1024'; readonly pub: string }
  readonly kid: string
}

export type RootIdentityRecipient = RootIdentityClassicRecipient | RootIdentityHybridRecipient

/** Transfer version 1 answers a classic recipient; version 2 answers a hybrid one. */
export interface RootIdentityTransfer {
  readonly format: 'astrale.instance-root-transfer'
  readonly version: 1 | 2
  readonly requestId: string
  readonly instance: string
  readonly issuer: string
  readonly subject: string
  readonly recipientThumbprint: string
  readonly jwe: string
}

export interface RetrievedRootIdentity {
  readonly instance: InstanceInfo
  readonly transfer: RootIdentityTransfer
}

/** A short-lived root credential Admin issues to whoever owns one Instance in the Admin sense. */
export interface InstanceRootToken {
  readonly token: string
  /** The Instance Kernel that issued the token, and the only one it authenticates at. */
  readonly issuer: string
  /** Epoch seconds. */
  readonly expiresAt: number
}

export type InvitationState =
  | 'pending'
  | 'accepted'
  | 'registering'
  | 'registered'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'failed'

export interface InvitationInfo {
  readonly id: string
  readonly email: string
  readonly state: InvitationState
  readonly access: 'member'
  readonly instance: string
  readonly invitedBy?: string
  readonly claimedBy?: string
  /** Shell User reserved on the Instance for this invitation; the accepting account registers onto it. */
  readonly user?: string
  readonly createdAt: string
  readonly expiresAt?: string
  readonly acceptedAt?: string
}

export class AdminInstanceNotFoundError extends AstraleError {
  constructor(readonly identifier: string) {
    super(
      'INSTANCE_NOT_FOUND',
      `No owned Admin Instance matches ${JSON.stringify(identifier)}.`,
      'Run `astrale instance list` to see your instances.',
    )
  }
}

/**
 * Match an owner-scoped Instance by domain, canonical Node Path, bare Node id, or the slug a
 * bookmark recorded. The list spans every Fleet: a slug held twice is refused rather than resolved to either.
 */
export function findOwnedInstance(
  instances: readonly InstanceInfo[],
  identifier: string,
): InstanceInfo | undefined {
  const address = parseInstanceAddress(identifier)
  const matches = instances.filter(
    (instance) =>
      (address !== undefined && sameHost(instance.url, address)) ||
      instance.slug === identifier ||
      instance.id === identifier ||
      (instance.id.startsWith('@') && instance.id.slice(1) === identifier),
  )
  if (matches.length > 1) throw instanceAmbiguous(identifier)
  return matches[0]
}

/** Several Instances answer to `identifier`: only an id names one of them. */
export function instanceAmbiguous(identifier: string): AstraleError {
  return new AstraleError(
    'INSTANCE_AMBIGUOUS',
    `Several Instances answer to "${identifier}".`,
    'Name the Instance by its domain or its @id: astrale instance list --admin-only --json',
  )
}

/** What to call an Instance: its permanent domain, or its Node Path before it has one. */
export function nameOfInstance(info: Pick<InstanceInfo, 'id' | 'url'>): string {
  return info.url === '' ? info.id : domainOf(info.url)
}

/** Human-readable non-ready lifecycle state for one Instance. */
export function formatInstanceState(info: InstanceInfo): string {
  return info.state === 'ready' ? '' : `${info.state}${info.phase ? ` (${info.phase})` : ''}`
}
