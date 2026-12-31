import { ResponseError } from '@astrale-os/sdk/client'

import type { AdminInstanceApi, InstanceInfo, RootIdentityRecipient } from '../../admin/instance'
import type { AdminConnectionOptions, ConnectionContext } from '../../connection'

import { connectAdminInstances, AdminInstanceNotFoundError } from '../../admin/instance'
import { resolveOrganizationPlace, type OrganizationPlace } from '../../admin/selection'
import { withAdminClientSession } from '../../connection'
import { reasonCode, reasonDetail } from '../../connection/reasons'
import { AstraleError } from '../../errors'
import { type InstanceOwnership, type KernelLocation, matchAdminInstance } from './ownership'

/** Resolve the Admin target and read only the caller-visible Instance inventory. */
export function listOwnedInstances(options: AdminConnectionOptions, includeRetired = false) {
  return withAdminClientSession(options, async (context) =>
    (await connectAdminInstances({ ...context, fleet: options.fleet })).list({ includeRetired }),
  )
}

/**
 * The caller's Instances and, when it administers the selected Fleet, that Fleet's whole
 * inventory. Only a listing reads it: creation and selection work on the caller's own Instances.
 */
export function listInstanceInventory(options: AdminConnectionOptions, includeRetired = false) {
  return withAdminClientSession(options, async (context) =>
    (await connectAdminInstances({ ...context, fleet: options.fleet })).inventory({
      includeRetired,
    }),
  )
}

/**
 * The same inventory, each Instance flagged with whether the caller owns it in the Admin sense
 * (`OwnInstanceOrAdministerAdminInstance`), decided in one batch within the same Admin session.
 */
export function listInstanceInventoryWithOwnership(
  options: AdminConnectionOptions,
  includeRetired = false,
): Promise<Array<InstanceInfo & { readonly owned: boolean }>> {
  return withAdminClientSession(options, async (context) => {
    const instances = await connectAdminInstances({ ...context, fleet: options.fleet })
    const inventory = await instances.inventory({ includeRetired })
    const owned = await instances.owns(inventory)
    return inventory.map((instance, index) => Object.freeze({ ...instance, owned: owned[index]! }))
  })
}

/**
 * Whether the caller owns, in the Admin sense, the Admin Instance serving one Kernel. Only the
 * caller-visible Instances are candidates: an owner always sees its own Instance.
 */
export function resolveInstanceOwnership(
  options: AdminConnectionOptions,
  kernel: KernelLocation,
): Promise<InstanceOwnership> {
  return withAdminClientSession(options, async (context) => {
    const instances = await connectAdminInstances(context)
    const match = matchAdminInstance(kernel, await instances.list())
    if (match === undefined) return Object.freeze({ status: 'not-managed' as const })
    if (match === 'ambiguous') return Object.freeze({ status: 'ambiguous' as const })
    const [owned] = await instances.owns([match])
    return Object.freeze({
      status: owned ? ('owned' as const) : ('not-owner' as const),
      instance: match.id,
    })
  })
}

/**
 * A short-lived root token of one exact Admin Instance. Admin issues it only while the caller owns
 * that Instance, so every renewal re-checks ownership.
 */
export function retrieveInstanceRootToken(options: AdminConnectionOptions, instance: string) {
  return withAdminClientSession(options, async (context) =>
    (await connectAdminInstances(context)).retrieveRootToken(instance),
  )
}

/** Read caller-visible inventory together with the exact local identity used for the Admin call. */
export function listOwnedInstancesWithIdentity(options: AdminConnectionOptions) {
  return withAdminClientSession(options, async (context) =>
    Object.freeze({
      instances: await (await connectAdminInstances({ ...context, fleet: options.fleet })).list(),
      ...(context.identity === undefined ? {} : { identity: context.identity }),
    }),
  )
}

/** Where a creation goes: the Fleet named, or else a place an Organization's subscription opens. */
export type InstanceCreationTarget = Partial<OrganizationPlace> & { readonly fleet?: string }

/** Create or resume one managed Instance from its durable Admin receipt. */
export function createOwnedInstance(
  options: AdminConnectionOptions & InstanceCreationTarget,
  slug: string,
  operationId?: string,
  /** The Organization and the place selected: a repeat of this creation names them. */
  onPlaceSelected?: (place: OrganizationPlace) => void,
  /** Called right before the creation is sent: every failure before it left nothing behind. */
  onSending?: () => void,
) {
  return withAdminClientSession(options, async (context) => {
    const { fleet, organization, on } = options
    const instances = await connectAdminInstances({ ...context, fleet })
    const inventory = await instances.list()
    const plan = planInstanceCreate(inventory, slug, operationId)
    // Inventory is caller-visible, not proof of creation ownership. Even ready
    // Instances must replay their receipt so Admin verifies its actor and input.
    if (fleet !== undefined) {
      onSending?.()
      return instances.createInFleet(fleet, slug, plan.operationId, organization)
    }
    const existing = inventory.find((instance) => instance.slug === slug)
    const placed = organization !== undefined && on !== undefined
    if (existing?.fleetId !== undefined && !placed) {
      // A receipt replays only through the Method that made it. The operation of an existing
      // Instance is retained, so its Fleet resumes it or refuses: it never creates another.
      onSending?.()
      try {
        return await instances.createInFleet(existing.fleetId, slug, plan.operationId, organization)
      } catch (error) {
        if (!madeElsewhere(error)) throw error
      }
    }
    const place = await resolveOrganizationPlace(
      context.session,
      { organization, on },
      existing?.id,
    )
    onPlaceSelected?.(place)
    onSending?.()
    return instances.create(place, slug, plan.operationId)
  })
}

const ACCESS_DENIED = 2004

/**
 * A Fleet the caller may not use, or a receipt that is not one of its `createInstance`. A creation
 * that failed is an `OPERATION_CONFLICT` too, which names its `rejection`: that is the answer.
 */
function madeElsewhere(error: unknown): boolean {
  if (!(error instanceof ResponseError)) return false
  if (error.code === ACCESS_DENIED) return true
  return (
    reasonCode(error.reason) === 'OPERATION_CONFLICT' &&
    reasonDetail(error.reason, 'rejection') === undefined
  )
}

type InstanceCreatePlan = Readonly<{ operationId?: string }>

/** @internal Resolve creation from durable caller-visible Admin state. */
export function planInstanceCreate(
  inventory: readonly InstanceInfo[],
  slug: string,
  operationId?: string,
): InstanceCreatePlan {
  const candidates = inventory.filter((instance) => instance.slug === slug)
  if (candidates.length > 1) {
    throw new AstraleError(
      'INSTANCE_RECOVERY_AMBIGUOUS',
      `More than one visible Admin Instance matches slug ${JSON.stringify(slug)}.`,
      'Inspect their creation receipts before retrying; no operation was selected.',
    )
  }
  const existing = candidates[0]
  if (existing !== undefined && operationId !== undefined && existing.operationId !== operationId)
    throw new AstraleError(
      'INSTANCE_OPERATION_CONFLICT',
      'This slug belongs to another creation operation.',
      existing.operationId === undefined
        ? 'Inspect the Instance in Admin.'
        : `To recover that request, use --operation ${existing.operationId}.`,
    )
  // Admin owns whether a failed journey can resume from retained effects. A failed
  // Instance is not proof that its provisioning Operation is terminal.
  if (
    existing?.state === 'ready' ||
    existing?.state === 'provisioning' ||
    existing?.state === 'failed'
  ) {
    if (existing.operationId === undefined) {
      throw new AstraleError(
        'INSTANCE_RECOVERY_UNAVAILABLE',
        `Instance ${JSON.stringify(slug)} has no retained creation operation id.`,
        'Inspect its Admin creation receipt before retrying; no new instance was requested.',
      )
    }
    return Object.freeze({ operationId: existing.operationId })
  }
  if (existing !== undefined) {
    throw new AstraleError(
      'INSTANCE_NOT_CREATABLE',
      `Instance ${JSON.stringify(slug)} is ${existing.state}.`,
      'Run `astrale instance list` to inspect it.',
    )
  }
  return Object.freeze(operationId === undefined ? {} : { operationId })
}

/** Run `work` on the caller-visible Instances of the selected Admin target. */
function withAdminInstances<Value>(
  options: AdminConnectionOptions,
  work: (instances: AdminInstanceApi, context: ConnectionContext) => Promise<Value>,
): Promise<Value> {
  return withAdminClientSession(options, async (context) =>
    work(await connectAdminInstances(context), context),
  )
}

/** Refresh one exact caller-visible Instance through its V2 receiver Method. */
export const statusOwnedInstance = (options: AdminConnectionOptions, identifier: string) =>
  withAdminInstances(options, (instances) => instances.status(identifier))

/** Delete one exact caller-visible Instance through its V2 receiver Method. */
export const deleteOwnedInstance = (options: AdminConnectionOptions, identifier: string) =>
  withAdminInstances(options, (instances) => instances.delete(identifier))

/** Retrieve one owner's root identity, sealed to a caller-generated ephemeral recipient. */
export function retrieveOwnedInstanceRootIdentity(
  options: AdminConnectionOptions,
  identifier: string,
  recipient: RootIdentityRecipient,
) {
  return withAdminInstances(options, async (instances, context) =>
    Object.freeze({
      ...(await instances.retrieveRootIdentity(identifier, recipient)),
      ...(context.identity === undefined ? {} : { ownerIdentity: context.identity }),
    }),
  )
}

/** Invite one external member to an exact caller-managed Instance. */
export function inviteOwnedInstance(
  options: AdminConnectionOptions,
  identifier: string,
  email: string,
  expiresInDays?: number,
) {
  return withAdminInstances(options, (instances) =>
    instances.invite(identifier, email, expiresInDays),
  )
}

/** Observe one retained Instance Invitation without reconciling or mutating it. */
export const statusManagedInvitation = (options: AdminConnectionOptions, invitation: string) =>
  withAdminInstances(options, (instances) => instances.statusInvitation(invitation))

/** Reconcile one Invitation sent by the active caller. */
export const reconcileOwnedInvitation = (options: AdminConnectionOptions, invitation: string) =>
  withAdminInstances(options, (instances) => instances.reconcileInvitation(invitation))

/** Resolve a known Instance in its own Admin session, whichever Fleet holds it. */
export function resolveOwnedInstance(options: AdminConnectionOptions, identifier: string) {
  return withAdminInstances(options, async (instances) => {
    try {
      return await instances.require(identifier)
    } catch (cause) {
      if (cause instanceof AdminInstanceNotFoundError) return undefined
      throw cause
    }
  })
}
