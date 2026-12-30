import type { ClientSession } from '@astrale-os/sdk/client/session'

import type { AstraleError } from '../../../errors'
import type { AdminGraphQueryApi } from '../../graph'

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

export interface AdminInstanceContext {
  readonly fleet?: string
  readonly session: ClientSession
  readonly graph: AdminGraphQueryApi
  /** The Kernel an alias leads to; asked of the alias itself unless a test answers. */
  readonly kernelBehind?: (address: string) => Promise<string | undefined>
}

export interface AdminInstanceApi {
  /** One Instance by its domain, permanent or alias, its Node Path or, for now, its slug. */
  require(identifier: string): Promise<InstanceInfo>
  list(options?: Readonly<{ includeRetired?: boolean }>): Promise<InstanceInfo[]>
  /** `organization` is a node path; without it, Admin takes the only one the caller administers. */
  create(slug: string, requestedOperationId?: string, organization?: string): Promise<InstanceInfo>
  status(identifier: string): Promise<InstanceInfo>
  delete(identifier: string): Promise<InstanceInfo>
  invite(identifier: string, email: string, expiresInDays?: number): Promise<InvitationInfo>
  retrieveRootIdentity(
    identifier: string,
    recipient: RootIdentityRecipient,
  ): Promise<RetrievedRootIdentity>
  statusInvitation(invitation: string): Promise<InvitationInfo>
  reconcileInvitation(invitation: string): Promise<InvitationInfo>
}

export class AdminInstanceNotFoundError extends AstraleError {
  constructor(identifier: string)
  readonly identifier: string
}

/** Each request carries a fresh operation id; Admin retains it to replay a lost reply. */
export function connectAdminInstances(context: AdminInstanceContext): Promise<AdminInstanceApi>
export function findOwnedInstance(
  instances: readonly InstanceInfo[],
  identifier: string,
): InstanceInfo | undefined
export function formatInstanceState(info: InstanceInfo): string
/** What to call an Instance: its permanent domain, or its Node Path before it has one. */
export function nameOfInstance(info: Pick<InstanceInfo, 'id' | 'url'>): string
