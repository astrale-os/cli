import type { IssuerId } from '@astrale-os/sdk/auth'
import type { ExchangeFailure, Fetch, ResponseError } from '@astrale-os/sdk/client'

import { credential, grant } from '@astrale-os/sdk/auth'
import { ExchangeError } from '@astrale-os/sdk/client'
import { ClientSession } from '@astrale-os/sdk/client/session'

import type { SourceIdentity } from './auth'
import type { CredentialPrincipal, SourceCredentialResolver } from './credential'
import type { ConnectionTarget } from './target'

import { AstraleError } from '../errors'
import { remainingCredentialLifetimeSeconds } from '../lib/credential-lifetime'
import { exchangeCallerProof } from '../lib/exchange-grant'
import { ExchangeCredentialCache } from '../state/exchange-credentials'
import {
  cachedCredentialTtlSeconds,
  exchangeCredentialTtlSeconds,
  preferredExchangeCredentialTtlSeconds,
  reusableCredentialTtlSeconds,
} from './lifetime'
import { CREDENTIAL_REFUSED, credentialRefused } from './reasons'
import { resendingClients } from './resend'

/** CLI error code of each Client exchange failure; a Domain refusal keeps the Domain's own code. */
const EXCHANGE_FAILURE_CODES: Readonly<Record<Exclude<ExchangeFailure, 'rejected'>, string>> =
  Object.freeze({
    discovery: 'TOKEN_EXCHANGE_DISCOVERY_FAILED',
    unsupported: 'TOKEN_EXCHANGE_UNSUPPORTED',
    unavailable: 'TOKEN_EXCHANGE_UNAVAILABLE',
    'invalid-response': 'TOKEN_EXCHANGE_PROTOCOL_ERROR',
    'source-exhausted': 'TOKEN_EXCHANGE_SOURCE_EXPIRED',
  })

/**
 * CLI codes of the exchange failures an issuer that moved since it was read causes: it no longer
 * serves an exchange (issuer unknown), or the Domain refuses the delegation (2002 AUTH_INVALID).
 */
const MOVED_ISSUER_CODES: ReadonlySet<string> = new Set([
  EXCHANGE_FAILURE_CODES.discovery,
  EXCHANGE_FAILURE_CODES.unsupported,
  EXCHANGE_FAILURE_CODES.unavailable,
  String(CREDENTIAL_REFUSED),
])

/** A target that names the exact Domain issuer its selected identity is exchanged at. */
export type ExchangeTarget = ConnectionTarget & { readonly domainIssuer: IssuerId }

/** Where one target exchanges its selected identity. */
export interface ExchangeIssuer {
  /**
   * The issuer a persisted credential may be selected with before any network I/O: an exact
   * issuer, or the issuer an installed Domain's pin named when it was last read.
   */
  known(): Promise<IssuerId | undefined>
  /** The issuer to exchange at; null when the Domain runs on the Kernel and the caller stays itself. */
  current(session: () => ClientSession, signal: AbortSignal): Promise<IssuerId | null>
  /**
   * After an exchange at `failed` failed as a moved issuer would: the issuer to retry at, or
   * undefined when the failure stands (the pin still names `failed`, or it cannot be read again).
   */
  moved(
    failed: IssuerId,
    session: () => ClientSession,
    signal: AbortSignal,
  ): Promise<IssuerId | null | undefined>
}

/**
 * Exchange exact authenticated User authority for a Domain bearer bound to this Kernel.
 *
 * The Client owns the exchange itself (`session.exchange`). The CLI keeps what outlives one
 * process: the persisted cache, the command-timeout lifetime rules, and its error codes. A
 * callable's Domain exchanges at the issuer its installed pin names, as `installed` holds it; a
 * target without it treats its issuer as exact.
 */
export function createExchangeCredentialResolver(
  target: ExchangeTarget,
  source: SourceCredentialResolver,
  fetch: Fetch,
  timeoutMs: number,
  cache = new ExchangeCredentialCache(),
  installed?: ExchangeIssuer,
  selectedPrincipal?: (principal: CredentialPrincipal) => void,
): SourceCredentialResolver {
  const select = (token: string, principal: CredentialPrincipal) => {
    selectedPrincipal?.(principal)
    return token
  }
  const domain = installed ?? exactIssuer(target.domainIssuer)
  const installationOwned = installed !== undefined
  requireExchangeTransport(target.kernelIssuer, target.domainIssuer)
  const cacheTtlSeconds = cachedCredentialTtlSeconds(timeoutMs)
  const reuseTtlSeconds = reusableCredentialTtlSeconds(timeoutMs)
  const exchangeTtlSeconds = exchangeCredentialTtlSeconds(timeoutMs)
  const preferredTtlSeconds = preferredExchangeCredentialTtlSeconds(timeoutMs)
  const needs = Object.freeze({ reused: reuseTtlSeconds, fresh: cacheTtlSeconds })
  return Object.freeze({
    async resolve(kernelIssuer: IssuerId, signal: AbortSignal): Promise<string> {
      requireLive(signal)
      const hintedIdentity = await readCacheIdentity(source)
      requireLive(signal)
      const known = await domain.known()
      requireLive(signal)
      // A remembered issuer can still exchange after its drain has ended. Validate its bearer on
      // a read-only Kernel call before handing it to any business call; replaying a command or a
      // failed business invocation would risk repeating side effects. A bearer the Kernel refuses
      // is forgotten, so no later command selects it again.
      const checked = async (key: ReturnType<typeof exchangeKey>, token: string) => {
        if (installationOwned && known !== undefined) {
          try {
            await confirmCredential(kernelIssuer, token, fetch, timeoutMs, signal)
          } catch (cause) {
            // A bearer that cannot be forgotten only costs the next command the same refusal.
            if (credentialRefused(cause)) await cache.delete(key, token).catch(() => undefined)
            throw cause
          }
        }
        requireLive(signal)
        return token
      }
      let refused: ResponseError | undefined
      const persisted = async (identity: SourceIdentity) => {
        if (known === undefined || refused !== undefined) return undefined
        const key = exchangeKey(kernelIssuer, known, identity)
        const cached = await cache.get(key, reuseTtlSeconds)
        requireLive(signal)
        if (cached === undefined) return undefined
        try {
          return await checked(key, cached)
        } catch (cause) {
          if (!credentialRefused(cause)) throw cause
          refused = cause
          return undefined
        }
      }
      if (hintedIdentity !== undefined) {
        const cached = await persisted(hintedIdentity)
        if (cached !== undefined) return select(cached, 'domain')
      }

      const sourceToken = await source.resolve(kernelIssuer, signal)
      const sourceIdentity = sourceCacheIdentity(sourceToken)
      requireLive(signal)
      if (!sameIdentity(hintedIdentity, sourceIdentity)) {
        const cached = await persisted(sourceIdentity)
        if (cached !== undefined) return select(cached, 'domain')
      }

      const exchange = sourceSession(
        kernelIssuer,
        sourceToken,
        fetch,
        timeoutMs,
        exchangeTtlSeconds,
        preferredTtlSeconds,
      )
      const exchangeAt = async (domainIssuer: IssuerId) => {
        requireExchangeTransport(kernelIssuer, domainIssuer)
        const key = exchangeKey(kernelIssuer, domainIssuer, sourceIdentity)
        const token = await cache.getOrRefresh(key, needs, async () => {
          const { session, ttlSeconds } = exchange.open()
          const exchanged = await exchangeThrough(session, domainIssuer, ttlSeconds, signal)
          const expiresAt = Math.floor(exchanged.expiresAt / 1_000)
          const caller = carriedCaller(exchanged.credential, expiresAt)
          if (caller.remainingSeconds < cacheTtlSeconds) {
            throw new AstraleError(
              'TOKEN_EXCHANGE_LIFETIME_INSUFFICIENT',
              'The Domain exchange credential cannot cover the requested command timeout.',
              `The Domain issuer returned ${Math.max(0, caller.remainingSeconds)} seconds but ${cacheTtlSeconds} are required. Use a shorter --timeout or update the Domain execution service.`,
            )
          }
          return {
            credential: exchanged.credential,
            expiresAt,
            user: caller.user,
            sourceIssuer: sourceIdentity.issuer,
            sourceSubject: sourceIdentity.subject,
          }
        })
        return checked(key, token)
      }
      const session = () => exchange.open().session
      try {
        const current = await domain.current(session, signal)
        requireLive(signal)
        // A Domain the Kernel hosts has no issuer to exchange at: the caller stays itself.
        if (current === null) return select(sourceToken, 'caller')
        try {
          if (refused !== undefined) throw refused
          return select(await exchangeAt(current), 'domain')
        } catch (failure) {
          if (!issuerMayHaveMoved(failure)) throw failure
          // Another concurrent resolution may already have updated `current`. The refused cached
          // bearer was still issued by `known`; compare the pin against that issuer.
          const failedIssuer = refused === undefined ? current : known!
          const moved = await domain.moved(failedIssuer, session, signal)
          requireLive(signal)
          if (moved === undefined) throw failure
          return moved === null
            ? select(sourceToken, 'caller')
            : select(await exchangeAt(moved), 'domain')
        }
      } finally {
        exchange.close()
      }
    },
  })
}

/** An exact issuer is never re-read: its failures stand. */
function exactIssuer(domainIssuer: IssuerId): ExchangeIssuer {
  return Object.freeze({
    known: async () => domainIssuer,
    current: async () => domainIssuer,
    moved: async () => undefined,
  })
}

function issuerMayHaveMoved(failure: unknown): boolean {
  return (
    (failure instanceof AstraleError && MOVED_ISSUER_CODES.has(failure.code)) ||
    credentialRefused(failure)
  )
}

/** Confirm a remembered issuer's authority without invoking any application callable. */
async function confirmCredential(
  kernelIssuer: IssuerId,
  token: string,
  fetch: Fetch,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<void> {
  const session = bearerSession(kernelIssuer, token, fetch, timeoutMs, 1)
  try {
    await session.auth.whoami({ signal })
  } finally {
    session.close()
  }
}

/** A Client Session at the Kernel that presents one bearer as it is. */
function bearerSession(
  kernelIssuer: IssuerId,
  credential: string,
  fetch: Fetch,
  timeoutMs: number,
  ttlSeconds: number,
): ClientSession {
  return new ClientSession({
    url: kernelIssuer,
    fetch,
    client: resendingClients(fetch, timeoutMs),
    timeoutMs,
    policy: {
      maximumRouteAgeMs: 60_000,
      ...(new URL(kernelIssuer).protocol === 'http:' ? { allowInsecureHttp: true } : {}),
    },
    auth: { ttlSeconds, resolve: () => ({ credential }) },
  })
}

function exchangeKey(kernelIssuer: IssuerId, domainIssuer: IssuerId, identity: SourceIdentity) {
  return Object.freeze({
    kernelIssuer,
    domainIssuer,
    sourceIssuer: identity.issuer,
    sourceSubject: identity.subject,
  })
}

function sameIdentity(left: SourceIdentity | undefined, right: SourceIdentity): boolean {
  return left?.issuer === right.issuer && left.subject === right.subject
}

/**
 * One Client Session per resolution, authenticated as the source caller: it reads the installed
 * issuer and runs the exchange, and opens only when either needs it.
 */
function sourceSession(
  kernelIssuer: IssuerId,
  sourceToken: string,
  fetch: Fetch,
  timeoutMs: number,
  requiredTtlSeconds: number,
  preferredTtlSeconds: number,
) {
  let opened: Readonly<{ session: ClientSession; ttlSeconds: number }> | undefined
  return Object.freeze({
    open() {
      if (opened !== undefined) return opened
      const ttlSeconds = delegationLifetime(sourceToken, requiredTtlSeconds, preferredTtlSeconds)
      opened = Object.freeze({
        ttlSeconds,
        session: bearerSession(kernelIssuer, sourceToken, fetch, timeoutMs, ttlSeconds),
      })
      return opened
    },
    close() {
      opened?.session.close()
    },
  })
}

/** One Client exchange; a delegation whose Kernel outcome is unknown is safe to request again. */
async function exchangeThrough(
  session: ClientSession,
  domainIssuer: IssuerId,
  ttlSeconds: number,
  signal: AbortSignal,
): Promise<{ readonly credential: string; readonly expiresAt: number }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await session.exchange(domainIssuer, { ttlSeconds, signal })
    } catch (cause) {
      if (attempt < 2 && unknownFunctionOutcome(cause)) continue
      throw exchangeFailure(cause, domainIssuer)
    }
  }
}

/** Map a Client exchange failure to its CLI code; other failures keep their own identity. */
function exchangeFailure(cause: unknown, domainIssuer: IssuerId): unknown {
  if (!(cause instanceof ExchangeError)) return cause
  if (cause.failure === 'rejected') {
    const refused = (cause.cause as { readonly payload?: { readonly code?: unknown } } | undefined)
      ?.payload
    const message = cause.cause instanceof Error ? cause.cause.message : cause.message
    return refused?.code === undefined
      ? new AstraleError('TOKEN_EXCHANGE_PROTOCOL_ERROR', cause.message, undefined, { cause })
      : new AstraleError(String(refused.code), message, undefined, { cause })
  }
  if (cause.failure === 'unsupported') {
    return new AstraleError(
      EXCHANGE_FAILURE_CODES.unsupported,
      `Domain issuer ${domainIssuer} does not advertise token exchange.`,
      'This command has no legacy token fallback.',
      { cause },
    )
  }
  return new AstraleError(EXCHANGE_FAILURE_CODES[cause.failure], cause.message, undefined, {
    cause,
  })
}

async function readCacheIdentity(
  source: SourceCredentialResolver,
): Promise<SourceIdentity | undefined> {
  try {
    return await source.cacheIdentity?.()
  } catch {
    return undefined
  }
}

function sourceCacheIdentity(sourceToken: string): SourceIdentity {
  const inspected = credential.inspect(sourceToken)
  if (
    typeof inspected.iss !== 'string' ||
    inspected.iss.length === 0 ||
    typeof inspected.sub !== 'string' ||
    inspected.sub.length === 0
  ) {
    throw new AstraleError(
      'TOKEN_EXCHANGE_SOURCE_INVALID',
      'The source identity credential has no stable issuer and subject.',
    )
  }
  return Object.freeze({ issuer: inspected.iss, subject: inspected.sub })
}

function unknownFunctionOutcome(cause: unknown): boolean {
  if (cause === null || typeof cause !== 'object') return false
  const error = cause as { readonly code?: unknown; readonly reason?: unknown }
  if (error.code === 5002) return true
  if (error.reason === null || typeof error.reason !== 'object') return false
  return (error.reason as { readonly code?: unknown }).code === 'FUNCTION_OUTCOME_UNKNOWN'
}

/** The preferred lifetime, bounded by the source; one that cannot give the required one is refused. */
function delegationLifetime(
  sourceToken: string,
  requiredTtlSeconds: number,
  preferredTtlSeconds: number,
): number {
  const expiresAt = credential.inspect(sourceToken).claims.exp
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) {
    throw new AstraleError(
      'TOKEN_EXCHANGE_SOURCE_INVALID',
      'The source identity credential has no valid expiration.',
    )
  }
  const remaining = remainingCredentialLifetimeSeconds(expiresAt)
  if (!Number.isSafeInteger(remaining) || remaining < 1) {
    throw new AstraleError(
      'TOKEN_EXCHANGE_SOURCE_EXPIRED',
      'The source identity credential has no lifetime available for token exchange.',
    )
  }
  if (remaining < requiredTtlSeconds) {
    throw new AstraleError(
      'TOKEN_EXCHANGE_SOURCE_LIFETIME_INSUFFICIENT',
      'The source credential cannot cover the requested command timeout.',
      `Refresh the identity session or use a shorter --timeout; ${remaining} seconds remain but ${requiredTtlSeconds} are required.`,
    )
  }
  return Math.min(preferredTtlSeconds, remaining)
}

/**
 * The caller-only Kernel proof the Domain bearer carries, its subject, and how long both the
 * outer bearer and that proof still live.
 */
function carriedCaller(
  token: string,
  outerExpiresAt: number,
): { readonly user: string; readonly remainingSeconds: number } {
  try {
    const inspected = credential.inspect(token)
    const carried = exchangeCallerProof(grant.acceptUnresolved(inspected.claims.grant).expr)
    if (carried === undefined) {
      throw new TypeError('Domain credential does not carry an identity proof.')
    }
    const proof = credential.inspect(carried)
    const proofExpiresAt = proof.claims.exp
    if (typeof proofExpiresAt !== 'number' || !Number.isSafeInteger(proofExpiresAt)) {
      throw new TypeError('Domain credential carries an identity proof without an expiration.')
    }
    if (typeof proof.sub !== 'string' || proof.sub.length === 0) {
      throw new TypeError('Domain credential carries an identity proof without a subject.')
    }
    return Object.freeze({
      user: proof.sub,
      remainingSeconds: remainingCredentialLifetimeSeconds(
        Math.min(outerExpiresAt, proofExpiresAt),
      ),
    })
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause
    throw new AstraleError(
      'TOKEN_EXCHANGE_PROTOCOL_ERROR',
      'Token exchange returned an invalid carried identity proof.',
      cause.message,
    )
  }
}

function requireExchangeTransport(kernelIssuer: IssuerId, domainIssuer: IssuerId): void {
  const kernel = new URL(kernelIssuer)
  const domain = new URL(domainIssuer)
  if (domain.protocol === 'https:') return
  if (domain.protocol === 'http:' && kernel.protocol === 'http:') return
  throw new AstraleError(
    'TOKEN_EXCHANGE_INSECURE',
    'An HTTP Domain issuer is allowed only with an explicitly configured HTTP Kernel target.',
  )
}

export function requireLive(signal: AbortSignal): void {
  if (!signal.aborted) return
  throw signal.reason instanceof Error
    ? signal.reason
    : new DOMException('The operation was aborted.', 'AbortError')
}
