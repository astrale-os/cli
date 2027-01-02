const MINIMUM_CREDENTIAL_TTL_SECONDS = 60
const MINIMUM_CACHEABLE_EXCHANGE_TTL_SECONDS = 4 * 60
const INVOCATION_RECEIPT_MARGIN_SECONDS = 5
const CACHE_HANDOFF_MARGIN_SECONDS = 5
const TOKEN_EXCHANGE_SETTLEMENT_MARGIN_SECONDS = 15
/**
 * The Kernel issues the carrier when the request has arrived, not when it was sent: a bearer handed
 * to a call must also outlive the upload of its input, 18 seconds for a deployment of 6 MB.
 */
const REQUEST_UPLOAD_MARGIN_SECONDS = 60

/** Cover the complete command deadline while preserving the existing short-command floor. */
export function invocationCredentialTtlSeconds(timeoutMs: number): number {
  return Math.max(MINIMUM_CREDENTIAL_TTL_SECONDS, invocationWindowSeconds(timeoutMs))
}

/** An explicit bearer cannot refresh; require only the command window and receipt margin. */
export function explicitCredentialTtlSeconds(timeoutMs: number): number {
  return invocationWindowSeconds(timeoutMs)
}

/** Keep the parent carrier valid through the command deadline and nested credential lifetime. */
export function nestedCredentialCarrierTtlSeconds(
  timeoutMs: number,
  nestedTtlSeconds: number,
): number {
  const value = nestedTtlSeconds + invocationWindowSeconds(timeoutMs)
  if (!Number.isSafeInteger(value)) {
    throw new TypeError('Nested credential TTL cannot fit inside one safe carrier lifetime.')
  }
  return value
}

/** Give the persisted cache a useful window below the normal five-minute source ceiling. */
export function exchangeCredentialTtlSeconds(timeoutMs: number): number {
  return Math.max(
    MINIMUM_CACHEABLE_EXCHANGE_TTL_SECONDS,
    unpersistedExchangeCredentialTtlSeconds(timeoutMs),
  )
}

/** What an exchange that no later command reuses needs: the command alone. */
export function unpersistedExchangeCredentialTtlSeconds(timeoutMs: number): number {
  return invocationCredentialTtlSeconds(timeoutMs) + TOKEN_EXCHANGE_SETTLEMENT_MARGIN_SECONDS
}

/** What to ask of an exchange when the source allows it: the needed window and a slow upload. */
export function preferredExchangeCredentialTtlSeconds(timeoutMs: number): number {
  return exchangeCredentialTtlSeconds(timeoutMs) + REQUEST_UPLOAD_MARGIN_SECONDS
}

/** Reuse a persisted bearer only while it still leaves a slow upload its margin. */
export function reusableCredentialTtlSeconds(timeoutMs: number): number {
  return invocationCredentialTtlSeconds(timeoutMs) + REQUEST_UPLOAD_MARGIN_SECONDS
}

/** Refresh a cached token before the final Session carrier can cross a second boundary. */
export function cachedCredentialTtlSeconds(timeoutMs: number): number {
  return invocationCredentialTtlSeconds(timeoutMs) + CACHE_HANDOFF_MARGIN_SECONDS
}

function invocationWindowSeconds(timeoutMs: number): number {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new TypeError('Invocation credential timeout must be a positive safe integer.')
  }
  return Math.ceil(timeoutMs / 1_000) + INVOCATION_RECEIPT_MARGIN_SECONDS
}
