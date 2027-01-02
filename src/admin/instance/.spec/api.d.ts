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

export interface AdminInstanceContext {
  readonly fleet?: string
  readonly session: ClientSession
  readonly graph: AdminGraphQueryApi
  /** The Kernel an alias leads to; asked of the alias itself unless a test answers. */
  readonly kernelBehind?: (address: string) => Promise<string | undefined>
}

export interface AdminInstanceApi {
  /** One Instance by its domain, permanent or alias, or its Node Path. A slug is refused. */
  require(identifier: string): Promise<InstanceInfo>
  list(options?: Readonly<{ includeRetired?: boolean }>): Promise<InstanceInfo[]>
  /** `organization` is a node path; without it, Admin takes the only one the caller administers. */
  create(slug: string, requestedOperationId?: string, organization?: string): Promise<InstanceInfo>
  status(identifier: string): Promise<InstanceInfo>
  delete(identifier: string): Promise<InstanceInfo>
  invite(identifier: string, email: string, expiresInDays?: number): Promise<InvitationInfo>
  statusInvitation(invitation: string): Promise<InvitationInfo>
  reconcileInvitation(invitation: string): Promise<InvitationInfo>
}

export class AdminInstanceNotFoundError extends AstraleError {
  constructor(identifier: string)
  readonly identifier: string
}

/** A short-lived root token of one exact Instance (`@<id>`), issued only to its owner. */
export function retrieveRootToken(
  session: Pick<ClientSession, 'call'>,
  instance: string,
): Promise<InstanceRootToken>

/** Admit Admin's root token answer; one past its expiry by this machine's clock is refused. */
export function acceptInstanceRootToken(input: unknown): InstanceRootToken

/** Each request carries a fresh operation id; Admin retains it to replay a lost reply. */
export function connectAdminInstances(context: AdminInstanceContext): Promise<AdminInstanceApi>
export function findOwnedInstance(
  instances: readonly InstanceInfo[],
  identifier: string,
): InstanceInfo | undefined
export function formatInstanceState(info: InstanceInfo): string
/** What to call an Instance: its permanent domain, or its Node Path before it has one. */
export function nameOfInstance(info: Pick<InstanceInfo, 'id' | 'url'>): string
