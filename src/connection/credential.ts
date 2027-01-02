import type { Fetch } from '@astrale-os/sdk/client'
import type { SessionAuth } from '@astrale-os/sdk/client/session'
import type { Path } from '@astrale-os/sdk/graph/path'

import { credential, type IssuerId } from '@astrale-os/sdk/auth'

import type { AstraleConfig } from '../lib/config'
import type { ExchangeIssuer, ExchangeTarget } from './exchange'
import type { ExecutionReceipt } from './execution'
import type { ConnectionOptions, ConnectionTarget } from './target'

import { AstraleError } from '../errors'
import { remainingCredentialLifetimeSeconds } from '../lib/credential-lifetime'
import { MemoryExchangeCredentialCache } from '../state/exchange-credentials'
import { resolveCredential, resolvePersistedIdpSourceIdentity, type SourceIdentity } from './auth'
import { createExchangeCredentialResolver, requireLive } from './exchange'
import {
  exchangeCredentialTtlSeconds,
  explicitCredentialTtlSeconds,
  invocationCredentialTtlSeconds,
  nestedCredentialCarrierTtlSeconds,
  unpersistedExchangeCredentialTtlSeconds,
} from './lifetime'
import { rootCredential } from './root'
import { registrationKeyForTarget } from './target'

const DELEGATION_TTL_SECONDS = 60

export type CredentialPrincipal = 'domain' | 'caller'

export interface SourceCredentialResolver {
  /** Stable local identity metadata may select an already-bound persisted exchange credential. */
  cacheIdentity?(): Promise<SourceIdentity | undefined>
  resolve(audience: IssuerId, signal: AbortSignal): Promise<string>
}

/** A nested credential can only be issued through the authenticated caller. */
export type CredentialIntent =
  | Readonly<{ principal?: 'domain'; nestedTtlSeconds?: never }>
  | Readonly<{ principal: 'caller'; nestedTtlSeconds?: number }>
  | Readonly<{ principal: 'callable'; path: Path; nestedTtlSeconds?: never }>
  | Readonly<{ principal: 'execution'; receipt: ExecutionReceipt; nestedTtlSeconds?: never }>

type CredentialResolver = typeof resolveCredential

/** Resolve source authority; an omitted Session delegation preserves exact current authority. */
export function createConnectionCredential(
  expectedSourceIssuer: IssuerId,
  source: SourceCredentialResolver,
  ttlSeconds = DELEGATION_TTL_SECONDS,
): SessionAuth {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1) {
    throw new TypeError('Connection credential ttlSeconds must be a positive safe integer.')
  }
  const resolveSource = source.resolve.bind(source)
  return Object.freeze({
    ttlSeconds,
    async resolve(
      _call: Parameters<SessionAuth['resolve']>[0],
      signal: Parameters<SessionAuth['resolve']>[1],
    ) {
      const resolved = await resolveSource(expectedSourceIssuer, signal)
      const delegatedTtlSeconds = sourceBoundDelegationTtl(resolved, ttlSeconds)
      return Object.freeze({
        credential: resolved,
        ...(delegatedTtlSeconds === undefined
          ? {}
          : { delegate: { ttlSeconds: delegatedTtlSeconds } }),
      })
    },
  })
}

/** Never request a destination carrier that could outlive its current source bearer. */
function sourceBoundDelegationTtl(input: string, requestedTtlSeconds: number): number | undefined {
  try {
    const expiresAt = credential.inspect(input).claims.exp
    if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) return undefined
    const remaining = remainingCredentialLifetimeSeconds(expiresAt)
    if (remaining < requestedTtlSeconds) {
      throw new AstraleError(
        'CREDENTIAL_LIFETIME_INSUFFICIENT',
        'The selected credential cannot cover the requested operation lifetime.',
        `Use a fresh identity session or shorten the requested timeout or token lifetime; ${Math.max(0, remaining)} seconds remain but ${requestedTtlSeconds} are required.`,
      )
    }
    return Math.max(1, Math.min(requestedTtlSeconds, remaining))
  } catch (cause) {
    if (cause instanceof AstraleError) throw cause
    // Preserve opaque explicit credentials; the Kernel remains their authority.
    return undefined
  }
}

/**
 * Bind CLI identity state and Core Auth delegation to one Session auth capability. A target that
 * names an installed Domain by origin exchanges at the issuer `installed` holds for the Kernel pin;
 * without one, the pin is read once for this credential.
 */
export function createCliCredential(
  target: ConnectionTarget,
  options: ConnectionOptions,
  config: AstraleConfig,
  fetch: Fetch = globalThis.fetch,
  timeoutMs = 30_000,
  intent: CredentialIntent = {},
  resolveSource: CredentialResolver = options.root === true
    ? rootCredential(target, options)
    : resolveCredential,
  installed?: ExchangeIssuer,
  selectedPrincipal?: (principal: CredentialPrincipal) => void,
): SessionAuth | undefined {
  if (intent.principal === 'callable' || intent.principal === 'execution') {
    throw new TypeError('Callable credentials require installed Domain resolution.')
  }
  if (intent.nestedTtlSeconds !== undefined && intent.principal !== 'caller') {
    throw new TypeError('Nested credential issuance requires the caller principal.')
  }
  validateCredentialSelection(options)
  if (options.anonymous === true) return undefined
  const exchange =
    options.creds === undefined && intent.principal !== 'caller'
      ? exchangeTarget(target)
      : undefined
  const useDomainPrincipal = exchange !== undefined
  const ttlSeconds =
    intent.nestedTtlSeconds === undefined
      ? options.creds === undefined
        ? invocationCredentialTtlSeconds(timeoutMs)
        : explicitCredentialTtlSeconds(timeoutMs)
      : nestedCredentialCarrierTtlSeconds(timeoutMs, intent.nestedTtlSeconds)
  // Root's exchange ends with this process: asking it for more than the command needs would only
  // refuse a machine whose clock is a little ahead.
  const exchangeTtlSeconds =
    options.root === true
      ? unpersistedExchangeCredentialTtlSeconds(timeoutMs)
      : exchangeCredentialTtlSeconds(timeoutMs)
  const authOptions = Object.freeze({
    ...(options.as === undefined ? {} : { as: options.as }),
    ...(options.creds === undefined ? {} : { creds: options.creds }),
    ...(target.defaultIdentity === undefined ? {} : { defaultIdentity: target.defaultIdentity }),
    minimumRemainingSeconds: useDomainPrincipal ? exchangeTtlSeconds : ttlSeconds,
  })
  const source: SourceCredentialResolver = {
    async cacheIdentity() {
      // Root is no local identity: a credential persisted for the person is never used for it.
      if (options.root === true) return undefined
      return resolvePersistedIdpSourceIdentity(authOptions)
    },
    async resolve(audience, signal) {
      requireLive(signal)
      const credential = await resolveSource(
        authOptions,
        config,
        audience,
        registrationKeyForTarget(target),
      )
      requireLive(signal)
      return credential
    },
  }
  const effective =
    exchange !== undefined
      ? createExchangeCredentialResolver(
          exchange,
          source,
          fetch,
          timeoutMs,
          // What root exchanges for stays in memory, as the root token does.
          options.root === true ? new MemoryExchangeCredentialCache() : undefined,
          installed,
          selectedPrincipal,
          exchangeTtlSeconds,
        )
      : {
          ...source,
          async resolve(audience: IssuerId, signal: AbortSignal) {
            const token = await source.resolve(audience, signal)
            selectedPrincipal?.('caller')
            return token
          },
        }
  return createConnectionCredential(target.kernelIssuer, effective, ttlSeconds)
}

/** The Domain a target's identity is exchanged at; without one, the identity acts for itself. */
function exchangeTarget(target: ConnectionTarget): ExchangeTarget | undefined {
  return target.domainIssuer === undefined
    ? undefined
    : { ...target, domainIssuer: target.domainIssuer }
}

/** Reject contradictory explicit credential selections before identity or network access. */
export function validateCredentialSelection(options: ConnectionOptions): void {
  if (options.as !== undefined && options.creds !== undefined) {
    throw new AstraleError('INVALID_FLAG', '--as cannot be combined with --creds.')
  }
  if (options.root === true && (options.creds !== undefined || options.anonymous === true)) {
    throw new AstraleError(
      'INVALID_FLAG',
      `--root cannot be combined with ${options.creds === undefined ? '--anonymous' : '--creds'}.`,
    )
  }
  if (options.anonymous !== true) return
  const conflicting = [
    ...(options.as === undefined ? [] : ['--as']),
    ...(options.creds === undefined ? [] : ['--creds']),
  ]
  if (conflicting.length === 0) return
  throw new AstraleError(
    'INVALID_FLAG',
    `--anonymous cannot be combined with ${conflicting.join(' or ')}.`,
  )
}
