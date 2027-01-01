import type { ClientSession } from '@astrale-os/sdk/client/session'
import type { Node, NodeId } from '@astrale-os/sdk/graph/node'

import { ClassKey } from '@astrale-os/sdk/graph/class'
import { Path } from '@astrale-os/sdk/graph/path'
import { MethodKey, PropertyKey } from '@astrale-os/sdk/schema'

import type { OrganizationPlace } from '../selection'

import { AstraleError } from '../../errors'
import { randomOperationId } from '../../lib/idempotency'
import {
  ALIAS_DOMAIN,
  parseInstanceAddress,
  instanceDomainRequired,
} from '../../lib/instance/address'
import { normalizeInstanceKernelUrl } from '../../lib/instance/bookmarks'
import { fetchKernelBehind } from '../../lib/meta'
import { AdminContract, callAdminMethod, callAdminStaticMethod } from '../contract'
import { readAllNodes, type AdminGraphQueryApi } from '../graph'
import {
  AdminInstanceNotFoundError,
  instanceAmbiguous,
  type InvitationInfo,
  type InstanceInfo,
  type InstanceRootToken,
  type InstanceState,
  type RetrievedRootIdentity,
  type RootIdentityRecipient,
  type RootIdentityTransfer,
} from './model'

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
  inventory(options?: Readonly<{ includeRetired?: boolean }>): Promise<InstanceInfo[]>
  /** Create or replay an Instance of an Organization, where its subscription opens. */
  create(
    place: OrganizationPlace,
    slug: string,
    requestedOperationId?: string,
  ): Promise<InstanceInfo>
  /**
   * Create or replay an Instance in one exact Fleet (`UseFleet`), whether a subscription opens it
   * or not. Without `organization`, Admin takes the only one the caller administers.
   */
  createInFleet(
    fleet: string,
    slug: string,
    requestedOperationId?: string,
    organization?: string,
  ): Promise<InstanceInfo>
  status(identifier: string): Promise<InstanceInfo>
  delete(identifier: string): Promise<InstanceInfo>
  invite(identifier: string, email: string, expiresInDays?: number): Promise<InvitationInfo>
  retrieveRootIdentity(
    identifier: string,
    recipient: RootIdentityRecipient,
  ): Promise<RetrievedRootIdentity>
  /**
   * Whether the caller owns each Instance in the Admin sense, in order: the Kernel decides
   * `OwnInstanceOrAdministerAdminInstance` for all of them in one batch.
   */
  owns(instances: readonly InstanceInfo[]): Promise<readonly boolean[]>
  /** A short-lived root token of one exact Instance (`@<id>`), issued only to its owner. */
  retrieveRootToken(instance: string): Promise<InstanceRootToken>
  statusInvitation(invitation: string): Promise<InvitationInfo>
  reconcileInvitation(invitation: string): Promise<InvitationInfo>
}

const MAXIMUM_INSTANCES = 10_000
const INSTANCE = ClassKey.of(AdminContract.classes.Instance)

/**
 * Connect the public Instance journey through stable Admin call paths. Routine
 * operations perform no schema discovery. No Host lifecycle method is present.
 */
export async function connectAdminInstances(
  context: AdminInstanceContext,
): Promise<AdminInstanceApi> {
  if (context.fleet !== undefined) Path.parse(context.fleet)

  /** The selected Fleet's id: Instance summaries name their Fleet by it. */
  const selectedFleet = async (): Promise<NodeId | undefined> => {
    if (context.fleet === undefined) return undefined
    const anchor = directNodePath(context.fleet)?.ast.anchor
    return anchor?.kind === 'id' ? anchor.id : readFleetId(context.graph, context.fleet)
  }

  const accessible = async (
    includeRetired: boolean,
    fleet: NodeId | undefined,
  ): Promise<InstanceInfo[]> => {
    const output = await callAdminStaticMethod(
      context.session,
      AdminContract.classes.Instance,
      'list',
      includeRetired ? { includeRetired: true } : {},
    )
    if (!Array.isArray(output)) throw new TypeError('Admin Instance inventory is invalid.')
    if (output.length > MAXIMUM_INSTANCES) {
      throw new TypeError('Admin Instance inventory exceeds its bound.')
    }
    const mine = output.map(instanceFromSummary)
    if (fleet === undefined) return mine
    const selected = Path.id(fleet).raw
    return mine.filter(({ fleetId }) => fleetId === selected)
  }

  /**
   * The Instances the caller may use, owned or reached through its directory memberships, in
   * every Fleet or in the selected one.
   */
  const list = async (
    options: Readonly<{ includeRetired?: boolean }> = {},
  ): Promise<InstanceInfo[]> => accessible(options.includeRetired === true, await selectedFleet())

  /**
   * What the caller sees of the selected Fleet: the Instances it may use and, for the Fleet's
   * administrators, its whole inventory. Their own entries keep what only the personal list
   * carries.
   */
  const inventory = async (
    options: Readonly<{ includeRetired?: boolean }> = {},
  ): Promise<InstanceInfo[]> => {
    const includeRetired = options.includeRetired === true
    const fleet = await selectedFleet()
    if (fleet === undefined) return accessible(includeRetired, fleet)
    const [own, administers] = await Promise.all([
      accessible(includeRetired, fleet),
      context.session.auth.can({ policy: AdminContract.policies.administerFleet, object: fleet }),
    ])
    if (!administers) return own
    const known = new Set(own.map(({ id }) => id))
    const contained = await readFleetInstances(context.graph, fleet, includeRetired)
    return [...contained.filter(({ id }) => !known.has(id)), ...own].sort(
      (left, right) => left.slug.localeCompare(right.slug) || left.state.localeCompare(right.state),
    )
  }

  const requireInstance = async (identifier: string): Promise<InstanceInfo> => {
    const direct = directNodePath(identifier)
    let found: InstanceInfo | undefined
    if (direct !== undefined) found = await readExactInstance(context.graph, direct)
    else {
      const address = parseInstanceAddress(identifier)
      const kernel =
        address === undefined
          ? undefined
          : normalizeInstanceKernelUrl(
              (await (context.kernelBehind ?? fetchKernelBehind)(address)) ?? address,
            )
      const nodes = await readAllNodes(
        context.graph,
        {
          query: 'astrale.query/7',
          list: {
            nodes: [INSTANCE],
            where:
              kernel === undefined
                ? namedBy(identifier)
                : {
                    op: 'eq',
                    property: AdminContract.properties.instance.issuer,
                    value: kernel,
                  },
            select: 'value',
          },
        },
        { label: 'Instance lookup', maximum: 100, maximumPages: 2 },
      )
      const candidates = nodes
        .map((node) => ({ node, instance: instanceFromNode(node) }))
        .filter(({ instance }) => instance.state !== 'deleted')
      if (candidates.length > 1) throw instanceAmbiguous(identifier)
      found = candidates[0]?.instance
      if (address === undefined && candidates[0] !== undefined) {
        const home = candidates[0].node.props[AdminContract.properties.instance.homeUrl]
        const url = optionalStringValue(home) ?? candidates[0].instance.url
        if (url !== '') throw instanceDomainRequired(identifier, url)
      }
    }
    if (found === undefined) throw new AdminInstanceNotFoundError(identifier)
    return found
  }

  const invokeInstance = async (
    method: 'status' | 'delete',
    identifier: string,
  ): Promise<InstanceInfo> => {
    const instance = await requireInstance(identifier)
    const output = await callAdminMethod(
      context.session,
      Path.parse(instance.id),
      MethodKey.of(AdminContract.classes.Instance, method),
      {
        operationId: operationId(method),
      },
    )
    return instanceFromSummary(output)
  }

  return Object.freeze({
    list,
    inventory,
    require: requireInstance,
    async create(place: OrganizationPlace, slug: string, requestedOperationId?: string) {
      return instanceFromSummary(
        await callAdminMethod(
          context.session,
          Path.parse(place.organization),
          MethodKey.of(AdminContract.classes.Organization, 'createInstance'),
          {
            operationId: requestedOperationId ?? operationId('create'),
            slug,
            ...(place.on === undefined ? {} : { on: place.on }),
          },
        ),
      )
    },
    async createInFleet(
      fleet: string,
      slug: string,
      requestedOperationId?: string,
      organization?: string,
    ) {
      const input = Object.freeze({
        operationId: requestedOperationId ?? operationId('create'),
        slug,
        // An Admin that knows no Organization refuses the field, so only a choice sends it.
        ...(organization === undefined ? {} : { organization: Path.parse(organization).raw }),
      })
      return instanceFromSummary(
        await callAdminMethod(
          context.session,
          Path.parse(fleet),
          MethodKey.of(AdminContract.classes.Fleet, 'createInstance'),
          input,
        ),
      )
    },
    status: (identifier: string) => invokeInstance('status', identifier),
    delete: (identifier: string) => invokeInstance('delete', identifier),
    async invite(identifier: string, email: string, expiresInDays?: number) {
      const instance = await requireInstance(identifier)
      const invitation = memberInstanceInvitationFromSummary(
        await callAdminMethod(
          context.session,
          Path.parse(instance.id),
          MethodKey.of(AdminContract.classes.Instance, 'inviteUser'),
          {
            operationId: operationId('invite'),
            email,
            ...(expiresInDays === undefined ? {} : { expiresInDays }),
          },
        ),
        'Admin Instance invitation does not match its requested scope.',
      )
      if (
        invitation.instance !== instance.id ||
        invitation.email.toLowerCase() !== email.toLowerCase()
      ) {
        throw new TypeError('Admin Instance invitation does not match its requested scope.')
      }
      return invitation
    },
    async retrieveRootIdentity(identifier: string, recipient: RootIdentityRecipient) {
      const instance = await requireInstance(identifier)
      const requestId = operationId('retrieve-root')
      const transfer = rootIdentityTransfer(
        await callAdminMethod(
          context.session,
          Path.parse(instance.id),
          MethodKey.of(AdminContract.classes.Instance, 'retrieveRootIdentity'),
          {
            requestId,
            recipient: { ...recipient },
          },
        ),
      )
      if (
        transfer.requestId !== requestId ||
        transfer.instance !== instance.id ||
        transfer.issuer !== instance.issuer ||
        transfer.recipientThumbprint !== recipient.kid
      ) {
        throw new TypeError('Admin root identity transfer does not match its requested scope.')
      }
      return Object.freeze({ instance, transfer })
    },
    async owns(instances: readonly InstanceInfo[]) {
      if (instances.length === 0) return []
      const policy = AdminContract.policies.ownInstanceOrAdministerAdminInstance
      const decisions = await context.session.auth.can(
        instances.map((instance) => ({ policy, object: instanceNodeId(instance.id) })),
      )
      if (decisions.length !== instances.length) {
        throw new TypeError('Admin ownership decisions are misaligned with their Instances.')
      }
      return decisions
    },
    async retrieveRootToken(instance: string) {
      const receiver = directNodePath(instance)
      if (receiver === undefined) throw new TypeError('Admin Instance id is invalid.')
      return rootToken(
        await callAdminMethod(
          context.session,
          receiver,
          MethodKey.of(AdminContract.classes.Instance, 'retrieveRootToken'),
          {},
        ),
      )
    },
    async statusInvitation(invitation: string) {
      const receiver = invitationReceiver(invitation)
      return instanceInvitationFromSummary(
        await callAdminMethod(
          context.session,
          receiver,
          MethodKey.of(AdminContract.classes.Invitation, 'status'),
          {},
        ),
        receiver,
        'status',
      )
    },
    async reconcileInvitation(invitation: string) {
      const receiver = invitationReceiver(invitation)
      return instanceInvitationFromSummary(
        await callAdminMethod(
          context.session,
          receiver,
          MethodKey.of(AdminContract.classes.Invitation, 'reconcile'),
          {
            operationId: operationId('reconcile-invitation'),
          },
        ),
        receiver,
        'reconciliation',
      )
    },
  })
}

function invitationReceiver(invitation: string): ReturnType<typeof Path.parse> {
  const receiver = directNodePath(invitation)
  if (receiver === undefined) throw new TypeError('Admin Invitation id is invalid.')
  return receiver
}

function instanceInvitationFromSummary(
  input: unknown,
  receiver: ReturnType<typeof Path.parse>,
  operation: 'status' | 'reconciliation',
): InvitationInfo {
  const invitation = memberInstanceInvitationFromSummary(
    input,
    `Admin Invitation ${operation} does not match its requested scope.`,
  )
  if (invitation.id !== receiver.raw) {
    throw new TypeError(`Admin Invitation ${operation} does not match its requested scope.`)
  }
  return invitation
}

/** A Fleet's whole Instance inventory, which its administrators read directly in the graph. */
async function readFleetInstances(
  graph: AdminGraphQueryApi,
  fleet: NodeId,
  includeRetired: boolean,
): Promise<InstanceInfo[]> {
  const nodes = await readAllNodes(
    graph,
    {
      query: 'astrale.query/7',
      list: {
        nodes: [INSTANCE],
        where: {
          op: 'and',
          operands: [
            { op: 'isExactly', class: INSTANCE },
            {
              op: 'exists',
              via: [ClassKey.of(AdminContract.edges.fleetContains)],
              direction: 'incoming',
              node: { op: 'id', ids: [fleet] },
            },
            ...(includeRetired
              ? []
              : [
                  {
                    op: 'eq',
                    property: PropertyKey.of(AdminContract.classes.Instance, 'operational'),
                    value: true,
                  } as const,
                ]),
          ],
        },
        select: 'value',
      },
    },
    { label: 'Fleet Instance inventory', maximum: MAXIMUM_INSTANCES, maximumPages: 40 },
  )
  return nodes.map((node) => ({ ...instanceFromNode(node), fleetId: Path.id(fleet).raw }))
}

async function readFleetId(graph: AdminGraphQueryApi, fleet: string): Promise<NodeId> {
  const nodes = await readAllNodes(
    graph,
    {
      query: 'astrale.query/7',
      list: {
        nodes: [{ path: Path.parse(fleet).raw }],
        where: { op: 'isExactly', class: ClassKey.of(AdminContract.classes.Fleet) },
        select: 'value',
      },
    },
    { label: 'Fleet lookup', maximum: 1, maximumPages: 1 },
  )
  if (nodes[0] === undefined) {
    throw new AstraleError(
      'FLEET_UNAVAILABLE',
      `Fleet ${fleet} is not visible.`,
      'Pass `--fleet @<id>` with the id of a Fleet you may use.',
    )
  }
  return nodes[0].id
}

async function readExactInstance(
  graph: AdminGraphQueryApi,
  instance: ReturnType<typeof Path.parse>,
): Promise<InstanceInfo | undefined> {
  const nodes = await readAllNodes(
    graph,
    {
      query: 'astrale.query/7',
      list: {
        nodes: [{ path: instance.raw }],
        where: { op: 'isExactly', class: INSTANCE },
        select: 'value',
      },
    },
    { label: 'Admin Instance lookup', maximum: 1, maximumPages: 1 },
  )
  if (nodes.length > 1) throw new TypeError('Admin Instance lookup returned more than one Node.')
  return nodes[0] === undefined ? undefined : instanceFromNode(nodes[0])
}

/**
 * The Instances a bare name may mean, to refuse it with their domain: the slug of an older one, or
 * the chosen name of one that records none (`https://<name>.on.astrale.cloud`).
 */
function namedBy(name: string) {
  const { slug, homeUrl } = AdminContract.properties.instance
  const recorded = { op: 'eq', property: slug, value: name } as const
  if (parseInstanceAddress(`${name}.${ALIAS_DOMAIN}`) === undefined) return recorded
  const urls = [`https://${name}.${ALIAS_DOMAIN}`, `https://${name}.astrale.cloud`]
  return {
    op: 'or',
    operands: [recorded, { op: 'in', property: homeUrl, values: urls }],
  } as const
}

function directNodePath(input: string): ReturnType<typeof Path.parse> | undefined {
  try {
    const parsed = Path.parse(input)
    return parsed.ast.anchor.kind === 'id' && parsed.ast.steps.length === 0 ? parsed : undefined
  } catch {
    return undefined
  }
}

/** The Node id a Policy decision names: Instance summaries carry it as a direct Node Path. */
function instanceNodeId(id: string): NodeId {
  const anchor = directNodePath(id)?.ast.anchor
  if (anchor?.kind !== 'id') throw new TypeError('Admin Instance id is invalid.')
  return anchor.id
}

/** Admit Admin's root token answer; a token past its expiry is refused here, not at the Kernel. */
function rootToken(input: unknown): InstanceRootToken {
  const value = record(input, 'Admin root token')
  const expiresAt = value.expiresAt
  if (
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Date.now() / 1_000
  ) {
    throw new TypeError('Admin root token expiration is invalid.')
  }
  const issuer = optionalHttpUrl(value.issuer, 'Admin root token issuer')
  if (issuer === undefined) throw new TypeError('Admin root token issuer is invalid.')
  return Object.freeze({
    token: requiredString(value.token, 'Admin root token'),
    issuer,
    expiresAt,
  })
}

function instanceFromNode(node: Node): InstanceInfo {
  const Instance = AdminContract.classes.Instance
  if (node.class !== ClassKey.of(Instance)) {
    throw new TypeError('Admin Instance inventory returned a non-Instance Node.')
  }
  // The contract names each Instance property after the summary field it carries.
  const properties = Object.entries(AdminContract.properties.instance)
  return instanceFromSummary({
    id: Path.id(node.id).raw,
    ...Object.fromEntries(properties.map(([field, key]) => [field, node.props[key]])),
  })
}

function instanceFromSummary(input: unknown): InstanceInfo {
  const value = record(input, 'Admin Instance summary')
  const failure = value.failure === undefined ? undefined : record(value.failure, 'Admin failure')
  const issuer = optionalHttpUrl(value.issuer, 'Admin Instance issuer')
  return Object.freeze({
    id: requiredNodePath(value.id, 'Admin Instance id'),
    ...(value.fleetId === undefined
      ? {}
      : { fleetId: requiredNodePath(value.fleetId, 'Admin Fleet id') }),
    slug: instanceLabel(value),
    ...(value.operationId === undefined
      ? {}
      : { operationId: requiredString(value.operationId, 'Admin Instance operation id') }),
    url: optionalStringValue(value.url) ?? '',
    ...(issuer === undefined ? {} : { issuer }),
    ...(value.hostId === undefined
      ? {}
      : { hostId: requiredNodePath(value.hostId, 'Admin Host id') }),
    ...(value.region === undefined
      ? {}
      : { region: requiredString(value.region, 'Admin Host region') }),
    ...(value.release === undefined
      ? {}
      : {
          release: requiredString(
            record(value.release, 'Admin Host release').version,
            'Admin Host release version',
          ),
        }),
    state: instanceState(value.state),
    ...(value.phase === undefined
      ? {}
      : { phase: requiredString(value.phase, 'Admin Instance phase') }),
    ...(failure === undefined
      ? {}
      : { error: requiredString(failure.message, 'Admin failure message') }),
    ...(value.createdAt === undefined
      ? {}
      : { createdAt: requiredString(value.createdAt, 'Admin Instance creation time') }),
    ...(value.updatedAt === undefined
      ? {}
      : { updatedAt: requiredString(value.updatedAt, 'Admin Instance update time') }),
    ...(value.organizationId === undefined
      ? {}
      : { organizationId: requiredString(value.organizationId, 'Admin organization id') }),
  })
}

/** The first label of the domain people open: an Instance records no slug any more. */
function instanceLabel(value: Readonly<Record<string, unknown>>): string {
  const recorded = optionalStringValue(value.slug)
  if (recorded !== undefined) return recorded
  const url = optionalStringValue(value.homeUrl) ?? optionalStringValue(value.url)
  // Before its address, only its id names it.
  if (url === undefined) return requiredNodePath(value.id, 'Admin Instance id').slice(1)
  return new URL(url).hostname.split('.')[0]!
}

function rootIdentityTransfer(input: unknown): RootIdentityTransfer {
  const value = record(input, 'Admin root identity transfer')
  const fields = [
    'format',
    'instance',
    'issuer',
    'jwe',
    'recipientThumbprint',
    'requestId',
    'subject',
    'version',
  ]
  const keys = Object.keys(value).sort()
  if (
    keys.length !== fields.length ||
    !keys.every((key, index) => key === fields[index]) ||
    value.format !== 'astrale.instance-root-transfer' ||
    (value.version !== 1 && value.version !== 2)
  ) {
    throw new TypeError('Admin root identity transfer is invalid.')
  }
  const subject = requiredString(value.subject, 'Admin root identity subject')
  const recipientThumbprint = p256Member(value.recipientThumbprint, 'Admin root identity recipient')
  const jwe = requiredString(value.jwe, 'Admin root identity JWE')
  // A version 2 header carries an ML-KEM-1024 ciphertext, and an ML-DSA root key is larger.
  if (jwe.length > (value.version === 1 ? 16_384 : 65_536) || jwe.split('.').length !== 5) {
    throw new TypeError('Admin root identity JWE is invalid.')
  }
  const requestId = requiredString(value.requestId, 'Admin root identity request')
  if (requestId.length > 256) throw new TypeError('Admin root identity request is invalid.')
  const issuer = optionalHttpUrl(value.issuer, 'Admin root identity issuer')
  if (issuer === undefined) throw new TypeError('Admin root identity issuer is required.')
  return Object.freeze({
    format: 'astrale.instance-root-transfer',
    version: value.version,
    requestId,
    instance: requiredNodePath(value.instance, 'Admin root identity Instance'),
    issuer,
    subject,
    recipientThumbprint,
    jwe,
  })
}

interface InvitationSummary {
  readonly id: string
  readonly email: string
  readonly state: InvitationInfo['state']
  readonly access: 'administrator' | 'member'
  readonly instance?: string
  readonly invitedBy?: string
  readonly claimedBy?: string
  readonly target?: InvitationTarget
  readonly createdAt: string
  readonly expiresAt?: string
  readonly acceptedAt?: string
}

/** The Shell User Admin reserved on the invited Instance; acceptance registers onto it. */
interface InvitationTarget {
  readonly instance: string
  readonly user: string
}

function invitationFromSummary(input: unknown): InvitationSummary {
  const value = record(input, 'Admin Invitation summary')
  const state = value.state
  if (
    state !== 'pending' &&
    state !== 'accepted' &&
    state !== 'registering' &&
    state !== 'registered' &&
    state !== 'completed' &&
    state !== 'cancelled' &&
    state !== 'expired' &&
    state !== 'failed'
  ) {
    throw new TypeError('Admin Invitation state is invalid.')
  }
  const access = value.access
  if (access !== 'administrator' && access !== 'member') {
    throw new TypeError('Admin Invitation access is invalid.')
  }
  return Object.freeze({
    id: requiredNodePath(value.id, 'Admin Invitation id'),
    email: requiredString(value.email, 'Admin Invitation email'),
    state,
    access,
    ...(value.instance === undefined
      ? {}
      : { instance: requiredNodePath(value.instance, 'Admin Invitation Instance') }),
    ...(value.invitedBy === undefined
      ? {}
      : { invitedBy: requiredNodePath(value.invitedBy, 'Admin Invitation sender') }),
    ...(value.claimedBy === undefined
      ? {}
      : { claimedBy: requiredNodePath(value.claimedBy, 'Admin Invitation claimant') }),
    ...(value.target === undefined ? {} : { target: invitationTarget(value.target) }),
    createdAt: requiredString(value.createdAt, 'Admin Invitation creation time'),
    ...(value.expiresAt === undefined
      ? {}
      : { expiresAt: requiredString(value.expiresAt, 'Admin Invitation expiry time') }),
    ...(value.acceptedAt === undefined
      ? {}
      : { acceptedAt: requiredString(value.acceptedAt, 'Admin Invitation acceptance time') }),
  })
}

function invitationTarget(input: unknown): InvitationTarget {
  const value = record(input, 'Admin Invitation target')
  return Object.freeze({
    instance: nodeId(value.instance, 'Admin Invitation target Instance'),
    user: nodeId(value.user, 'Admin Invitation target User'),
  })
}

/** Admin records target Nodes as bare IDs; the CLI prints them as `@id` Paths. */
function nodeId(input: unknown, label: string): string {
  const value = requiredString(input, label)
  return requiredNodePath(value.startsWith('@') ? value : `@${value}`, label)
}

function memberInstanceInvitationFromSummary(input: unknown, scopeError: string): InvitationInfo {
  const { target, ...invitation } = invitationFromSummary(input)
  if (invitation.instance === undefined || invitation.access !== 'member') {
    throw new TypeError(scopeError)
  }
  if (target !== undefined && target.instance !== invitation.instance) {
    throw new TypeError(scopeError)
  }
  return Object.freeze({
    ...invitation,
    access: 'member',
    instance: invitation.instance,
    ...(target === undefined ? {} : { user: target.user }),
  })
}

function instanceState(input: unknown): InstanceState {
  if (
    input === 'provisioning' ||
    input === 'ready' ||
    input === 'deleting' ||
    input === 'failed' ||
    input === 'deleted'
  ) {
    return input
  }
  throw new TypeError('Admin Instance state is invalid.')
}

function requiredString(input: unknown, label: string): string {
  if (typeof input !== 'string' || input.length === 0) throw new TypeError(`${label} is invalid.`)
  return input
}

function p256Member(input: unknown, label: string): string {
  const value = requiredString(input, label)
  if (!/^[A-Za-z0-9_-]{43}$/u.test(value)) throw new TypeError(`${label} is invalid.`)
  return value
}

function requiredNodePath(input: unknown, label: string): string {
  const value = requiredString(input, label)
  try {
    return Path.parse(value).raw
  } catch {
    throw new TypeError(`${label} is invalid.`)
  }
}

function optionalStringValue(input: unknown): string | undefined {
  if (input === undefined) return undefined
  return requiredString(input, 'Admin string value')
}

function optionalHttpUrl(input: unknown, label: string): string | undefined {
  if (input === undefined) return undefined
  const value = requiredString(input, label)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new TypeError(`${label} is invalid.`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new TypeError(`${label} is invalid.`)
  }
  return value
}

function record(input: unknown, label: string): Readonly<Record<string, unknown>> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError(`${label} is invalid.`)
  }
  return input as Readonly<Record<string, unknown>>
}

/** A fresh operation id per request; Admin retains it to replay a lost reply. */
function operationId(
  kind: 'create' | 'status' | 'delete' | 'invite' | 'retrieve-root' | 'reconcile-invitation',
): string {
  return randomOperationId('cli', 'instance', kind)
}
