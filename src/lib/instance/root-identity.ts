import type { JWK } from 'jose'

import { ResponseError } from '@astrale-os/sdk/client'

import type { InstanceInfo, RootIdentityRecipient } from '../../admin/instance'
import type { AdminConnectionOptions } from '../../connection'
import type {
  Identity,
  IdentityExport,
  IdentityImportOptions,
  RootIdentityRecipientContext,
  RootIdentityTransferFormat,
} from '../../identity'

import { AstraleError, IssuerUnreachableError } from '../../errors'
import {
  createRootIdentityRecipient,
  decodeRootIdentityTransfer,
  findIdentity,
  importIdentity,
  isHybridRecipient,
  readIdentities,
} from '../../identity'
import { signIdentityCredential } from '../../keys/index'
import { ExchangeCredentialCache, SESSION_ROUTE_STORE } from '../../state'
import { kernelKnows } from '../admin/activation'
import { retrieveOwnedInstanceRootIdentity } from '../admin/instances'
import { checkIssuerReachability, publishesKey } from '../meta'
import { log } from '../terminal/log'
import { upsertManagedBookmark } from './bookmarks'

type RootIdentityVerification = 'live-jwks' | 'host-sealed'

export interface ImportedInstanceRootIdentity {
  readonly instance: InstanceInfo
  readonly name: string
  readonly identity: Identity
  readonly replaced: boolean
  readonly verification: RootIdentityVerification
  readonly bookmarkError?: unknown
}

interface ImportInstanceRootIdentityOptions {
  readonly bookmark?: boolean
  readonly replace?: IdentityImportOptions['replace']
}

interface Retrieval {
  readonly instance: InstanceInfo
  readonly transfer: Awaited<ReturnType<typeof retrieveOwnedInstanceRootIdentity>>['transfer']
  readonly ownerIdentity?: string
}

interface Dependencies {
  readonly createRecipient: (
    format?: RootIdentityTransferFormat,
  ) => Promise<RootIdentityRecipientContext>
  readonly retrieve: (
    options: AdminConnectionOptions,
    identifier: string,
    recipient: RootIdentityRecipient,
  ) => Promise<Retrieval>
  readonly decode: typeof decodeRootIdentityTransfer
  readonly readIdentities: typeof readIdentities
  readonly importIdentity: typeof importIdentity
  readonly checkIssuer: typeof checkIssuerReachability
  readonly kernelKnows: typeof kernelKnows
  readonly bookmark: typeof upsertManagedBookmark
  readonly clearCaches: () => Promise<void>
  readonly warn: (message: string) => void
}

const defaults: Dependencies = {
  createRecipient: createRootIdentityRecipient,
  retrieve: retrieveOwnedInstanceRootIdentity,
  decode: decodeRootIdentityTransfer,
  readIdentities,
  importIdentity,
  checkIssuer: checkIssuerReachability,
  kernelKnows,
  bookmark: upsertManagedBookmark,
  clearCaches: async () => {
    await new ExchangeCredentialCache().clear()
    SESSION_ROUTE_STORE.clear()
  },
  warn: log.warn,
}

/** Retrieve, authenticate, and install the canonical local root identity. */
export async function importInstanceRootIdentity(
  connection: AdminConnectionOptions,
  identifier: string,
  options: ImportInstanceRootIdentityOptions = {},
  dependencies: Partial<Dependencies> = {},
): Promise<ImportedInstanceRootIdentity> {
  const deps = { ...defaults, ...dependencies }
  let recipient = await deps.createRecipient()
  let retrieved: Retrieval
  try {
    retrieved = await deps.retrieve(connection, identifier, recipient.recipient)
  } catch (error) {
    // Admin and Host releases that predate the hybrid recipient refuse it as invalid input.
    // Only then, ask again with the version 1 P-256 recipient they understand.
    if (!isHybridRecipient(recipient) || !refusesRecipient(error)) throw error
    deps.warn(
      'Admin does not accept the post-quantum root transfer yet; retrieving with the classic P-256 transfer.',
    )
    recipient = await deps.createRecipient('classic')
    retrieved = await deps.retrieve(connection, identifier, recipient.recipient)
  }
  const issuer = retrieved.instance.issuer
  if (issuer === undefined) {
    throw new AstraleError(
      'INSTANCE_ROOT_IDENTITY_UNAVAILABLE',
      'Admin Instance is missing its root issuer.',
    )
  }

  const scope = Object.freeze({
    instance: retrieved.instance.id,
    issuer,
    requestId: retrieved.transfer.requestId,
    recipientThumbprint: recipient.recipient.kid,
    subject: retrieved.transfer.subject,
  })
  const envelope = await deps.decode(retrieved.transfer, recipient, scope)
  const verification = await verifyLiveIdentity(retrieved.instance, envelope, deps)

  const name = `${retrieved.instance.slug}-root`
  const store = await deps.readIdentities()
  const replaced = findIdentity(store, name) !== undefined
  const identity = await deps.importIdentity(envelope, {
    name,
    issuer,
    replace: options.replace ?? true,
  })
  await deps.clearCaches()

  let bookmarkError: unknown
  if (options.bookmark !== false) {
    try {
      await deps.bookmark({
        slug: retrieved.instance.slug,
        url: retrieved.instance.url,
        ...(retrieved.instance.organizationId
          ? { organizationId: retrieved.instance.organizationId }
          : {}),
        ...(retrieved.ownerIdentity ? { defaultIdentity: retrieved.ownerIdentity } : {}),
        activateWhenEmpty: false,
      })
    } catch (error) {
      bookmarkError = error
    }
  }

  return Object.freeze({
    instance: retrieved.instance,
    name,
    identity,
    replaced,
    verification,
    ...(bookmarkError === undefined ? {} : { bookmarkError }),
  })
}

/**
 * Ask the live Instance whether the identity is its own. Its name says nothing about its key, so
 * each is checked: the Instance publishes the key, and accepts what that key signs under that name.
 */
async function verifyLiveIdentity(
  instance: InstanceInfo,
  envelope: IdentityExport,
  dependencies: Pick<Dependencies, 'checkIssuer' | 'kernelKnows'>,
): Promise<RootIdentityVerification> {
  const { issuer } = instance
  if (instance.state !== 'ready' || issuer === undefined) return 'host-sealed'
  let keys: JWK[]
  try {
    keys = (await dependencies.checkIssuer(instance.url, issuer)).keys
  } catch (error) {
    if (error instanceof IssuerUnreachableError) return 'host-sealed'
    throw error
  }
  if (!(await publishesKey(keys, envelope.publicJwk))) {
    throw new AstraleError(
      'INVALID_ROOT_IDENTITY_TRANSFER',
      'The live Instance JWKS does not publish the retrieved root identity.',
    )
  }
  const credential = await signIdentityCredential({
    privateJwk: envelope.privateJwk,
    kid: envelope.kid ?? `${envelope.subject}-key`,
    issuer,
    subject: envelope.subject,
    audience: issuer,
  })
  if (!(await dependencies.kernelKnows(issuer, credential, AbortSignal.timeout(15_000)))) {
    throw new AstraleError(
      'INVALID_ROOT_IDENTITY_TRANSFER',
      'The live Instance does not accept the name of the retrieved root identity.',
    )
  }
  return 'live-jwks'
}

/** Protocol refusals of a request shape: INVALID_REQUEST, VALIDATION_ERROR, UNSUPPORTED. */
const RECIPIENT_REFUSALS = new Set([1002, 1003, 4002])

function refusesRecipient(error: unknown): boolean {
  return error instanceof ResponseError && RECIPIENT_REFUSALS.has(error.code)
}
