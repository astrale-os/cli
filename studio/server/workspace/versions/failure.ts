/**
 * The status of a remote fact, from the refusal the `astrale` CLI composed for its caller: a
 * registry read's CT29 document, or a code the platform names in its own output. Raw diagnostics
 * are never relayed, so nothing the CLI did not compose for a caller reaches one.
 */
import type { RemoteFailure } from '../../../shared/contracts/versions'

export type FailureStatus = RemoteFailure['status']

/** One refusal the CLI composed for its caller. */
export interface CliRefusal {
  code: string
  message: string
  details?: Record<string, unknown>
}

/** No usable session: the caller must sign in again. */
const SIGNED_OUT = new Set([
  'AUTH_ERROR',
  'NO_IDENTITY',
  'IDENTITY_KEY_MISSING',
  'IDENTITY_KEYPAIR_INCOMPLETE',
  'IDP_SESSION_MISSING',
  'IDP_SESSION_INVALID',
  'IDP_SESSION_NO_REFRESH_TOKEN',
  'IDP_SESSION_COPIED',
  'IDP_ID_TOKEN_MISSING',
  'IDP_TOKEN_REFUSED',
  'IDP_LOGIN_FAILED',
  'TOKEN_EXCHANGE_SOURCE_INVALID',
  'TOKEN_EXCHANGE_SOURCE_EXPIRED',
])

/** Admin, the registry, a deployment or the identity provider could not be reached. */
const OFFLINE = new Set([
  'CONNECTION_ERROR',
  'TRANSPORT_ERROR',
  'ADMIN_BACKEND_UNAVAILABLE',
  'IDP_DISCOVERY_FAILED',
  'INSTANCE_DISCOVERY_FAILED',
  'TOKEN_EXCHANGE_DISCOVERY_FAILED',
  'TOKEN_EXCHANGE_UNAVAILABLE',
  'PUBLICATION_RELEASE_UNREACHABLE',
])

const NOT_FOUND = new Set(['REGISTRY_DOMAIN_NOT_FOUND', 'PUBLICATION_NOT_FOUND'])

/** The CLI could not run the command at all, or could not read what it was answered. */
const FAILED = new Set(['USAGE_ERROR', 'UNEXPECTED_ERROR', 'MISSING_ARG', 'INVALID_INPUT'])

/**
 * The status a coded refusal stands for. `REGISTRY_UNAVAILABLE` is offline when nothing answered
 * (`transport`) or the registry asks for a rerun (`retryable`), and a failure when the CLI could
 * not read the answer. Any other code is the registry's or the CLI's refusal of this read.
 */
export function statusOfRefusal(refusal: CliRefusal): FailureStatus {
  const { code, details } = refusal
  if (SIGNED_OUT.has(code)) return 'signed-out'
  if (OFFLINE.has(code)) return 'offline'
  if (NOT_FOUND.has(code)) return 'not-found'
  if (FAILED.has(code)) return 'failed'
  if (code === 'REGISTRY_UNAVAILABLE') {
    return details?.reason === 'transport' || details?.retryable === true ? 'offline' : 'failed'
  }
  return 'refused'
}
