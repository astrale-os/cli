import { ResponseError, TransportError } from '@astrale-os/sdk/client'

import { sentAgain, undispatched } from '../../connection/reasons'
import { AstraleError } from '../../errors'
import { publicationFromAdmin } from './decode'
import { ASTRALE_NAMESPACES, RegistryError, type RegistryErrorCode } from './model'

/** The RELEASE_INVALID reasons that say Admin found nothing to read at the deployment. */
const UNREACHABLE_REASONS = new Set(['release-absent', 'bundle-absent'])

/**
 * The `BACKEND_UNAVAILABLE` reasons that say nothing was written, so nothing changed: the Kernel's
 * submission-phase refusals (kernel `ports/mutation/backend.port.ts`
 * `MutationSubmissionFailureCode`): Admin answers a commit the Kernel did not submit with its own
 * retryable `BACKEND_UNAVAILABLE` whose reason is that code (CT27). The Kernel's retry reasons
 * (`SERVER_DRAINING`, `CAPACITY_EXHAUSTED`, `INSTANCE_MAINTENANCE`) are not among them: Admin can
 * pass on the one a read met after its commit, so only a declaration that nothing was dispatched
 * says that such a refusal changed nothing.
 */
const NOT_SUBMITTED_REASONS = new Set([
  'MUTATION_CAPACITY_EXHAUSTED',
  'MUTATION_BACKEND_UNAVAILABLE',
  'MUTATION_CANCELLED',
  'MUTATION_DEADLINE_EXCEEDED',
])

/** The Kernel's `BACKEND_UNAVAILABLE`: the backend refuses now and may answer later. */
const BACKEND_UNAVAILABLE = 5001

/**
 * The families a Domain can declare a refusal in: VALIDATION_ERROR, NOT_FOUND, CONFLICT and
 * UNSUPPORTED. Such an answer with a reason is a decision: nothing of the change was made.
 */
const DECLARED_FAMILIES: ReadonlySet<number> = new Set([1003, 3002, 4001, 4002])

/** What a registry command does: a claim is a change with its own refusals. */
type RegistryAction = 'read' | 'change' | 'claim'

/** What is known of the Functions of Admin a registry command calls. */
const REGISTRY_FUNCTION = { plain: true } as const

const MAY_HAVE_APPLIED = 'the change may have applied. Rerun the same command: it is idempotent.'

/**
 * Translate one failure of a registry read or change into the CT29 vocabulary. Admin's declared
 * refusals (CT27, as Admin's one `Domain` registry ships them) keep their details, and one this CLI
 * does not know is `REGISTRY_REFUSED` with Admin's own code, message and details; Kernel protocol
 * refusals keep their numeric code in `details.status`. CLI errors (target, credential, input,
 * local files) pass through unchanged. Rerunning a command after REGISTRY_UNAVAILABLE is always
 * safe; it can help only when `details.retryable` is true.
 */
export function registryFailure(error: unknown, action: RegistryAction): AstraleError {
  if (error instanceof AstraleError) return error
  if (error instanceof TransportError) {
    const last = error.context.kind === 'invocation' ? error.context.delivery : undefined
    const delivery = action !== 'read' && sentAgain(error, REGISTRY_FUNCTION) ? 'unknown' : last
    return new RegistryError(
      'REGISTRY_UNAVAILABLE',
      action !== 'read' && delivery === 'unknown'
        ? `Admin did not answer; ${MAY_HAVE_APPLIED}`
        : 'Admin did not answer.',
      {
        reason: 'transport',
        phase: error.phase,
        ...(delivery === undefined ? {} : { delivery }),
        retryable: true,
      },
      { cause: error },
    )
  }
  if (error instanceof ResponseError) {
    const failure = responseFailure(error, action)
    // Another send came before this answer: what it refuses says nothing of that one.
    return action === 'read' ||
      !sentAgain(error, REGISTRY_FUNCTION) ||
      failure.details?.delivery === 'unknown'
      ? failure
      : new RegistryError(
          failure.code as RegistryErrorCode,
          `${failure.message} That answers the last send only. An earlier one was refused for now, and ${MAY_HAVE_APPLIED}`,
          { ...failure.details, delivery: 'unknown' },
          { cause: error },
        )
  }
  return new RegistryError(
    'REGISTRY_UNAVAILABLE',
    error instanceof TypeError
      ? `Admin answered something this CLI cannot read: ${error.message}`
      : `The registry command failed in this CLI: ${error instanceof Error ? error.message : String(error)}`,
    { reason: error instanceof TypeError ? 'response-invalid' : 'client' },
    { cause: error },
  )
}

function responseFailure(error: ResponseError, action: RegistryAction): RegistryError {
  const code = error.reason?.code
  const details = (error.reason?.details ?? {}) as Readonly<Record<string, unknown>>
  const options = { cause: error }
  switch (code) {
    case 'PUBLICATION_VERSION_CONFLICT': {
      let existing
      try {
        existing = publicationFromAdmin(details.existing).summary
      } catch {
        return unavailable(error, 'response-invalid')
      }
      return new RegistryError(
        'PUBLICATION_VERSION_CONFLICT',
        `Version ${existing.version} already names release ${existing.releaseDigest}; publish a higher version.`,
        { existing },
        options,
      )
    }
    case 'RELEASE_DIGEST_MISMATCH':
      return new RegistryError(
        'PUBLICATION_RELEASE_MISMATCH',
        'The deployment does not serve the release digest the request names.',
        pick(details, ['expected', 'served']),
        options,
      )
    case 'RELEASE_INVALID': {
      const reason = typeof details.reason === 'string' ? details.reason : undefined
      return UNREACHABLE_REASONS.has(reason ?? '')
        ? new RegistryError(
            'PUBLICATION_RELEASE_UNREACHABLE',
            'Admin found no release to read at the deployment URL.',
            { reason },
            options,
          )
        : new RegistryError(
            'PUBLICATION_RELEASE_MISMATCH',
            'The deployment does not serve a release this Domain can publish.',
            reason === undefined ? {} : { reason },
            options,
          )
    }
    case 'VERSION_INVALID':
      return new RegistryError(
        'PUBLICATION_VERSION_INVALID',
        'Admin refused the version: SemVer 2.0.0 without a leading v or build metadata.',
        pick(details, ['version']),
        options,
      )
    case 'RELEASE_UNAVAILABLE':
      return new RegistryError(
        'PUBLICATION_RELEASE_UNREACHABLE',
        'Admin could not read the deployment now; rerun the same command.',
        { retryable: true, ...pick(details, ['reason']) },
        options,
      )
    case 'DOMAIN_ORIGIN_RESERVED':
      return new RegistryError(
        'REGISTRY_ORIGIN_RESERVED',
        `Origins under ${NAMESPACES} are registered by Astrale operators.`,
        pick(details, ['origin']),
        options,
      )
    case 'DOMAIN_ORIGIN_NOT_PROVEN':
      return originNotProven(error, details)
    case 'DOMAIN_CONFLICT':
      if (details.reason === 'registered-to-another-administrator')
        return new RegistryError(
          'REGISTRY_ORIGIN_CLAIMED',
          'Another account administers the Domain of this origin; one of its administrators grants access.',
          {},
          options,
        )
      if (details.reason !== 'changed-concurrently') break
      // The only reason `publish`, `yank` and `unyank` throw: a concurrent change failed the one
      // guarded commit, nothing changed and a rerun decides again.
      return new RegistryError(
        'REGISTRY_UNAVAILABLE',
        'Admin could not complete the change now; rerun the same command.',
        { retryable: true, ...pick(details, ['reason']) },
        options,
      )
    default:
      break
  }
  // No Query of a read runs code of Admin: only a Method answers a refusal Admin declares.
  if (action !== 'read' && error.reason !== undefined && DECLARED_FAMILIES.has(error.code))
    return refusedByAdmin(error, error.reason)
  if (error.code >= 2001 && error.code <= 2004) {
    return new RegistryError(
      'REGISTRY_FORBIDDEN',
      error.code !== 2004
        ? 'Admin refused the credential.'
        : action === 'claim'
          ? 'Admin refused this caller the claim: an origin is claimed by an Admin account.'
          : action === 'change'
            ? 'Admin refused this caller: the change needs domain_admin on the Domain.'
            : 'Admin refused this caller the read.',
      { status: error.code },
      options,
    )
  }
  if (error.code === 3002) {
    return new RegistryError(
      'REGISTRY_DOMAIN_NOT_FOUND',
      'Admin knows no such Domain or Publication for this caller.',
      { status: error.code },
      options,
    )
  }
  if (error.code >= 5000 && error.code < 6000) return serverFailure(error, action)
  return unavailable(error)
}

/**
 * `DOMAIN_ORIGIN_NOT_PROVEN`, of a claim and of a new version: no verified domain proves the origin.
 * The message says what is missing, what to do and where; a reason this CLI does not know is said
 * in Admin's own words.
 */
function originNotProven(
  error: ResponseError,
  details: Readonly<Record<string, unknown>>,
): RegistryError {
  const origin = typeof details.origin === 'string' ? details.origin : undefined
  const reason = typeof details.reason === 'string' ? details.reason : undefined
  const verifyAt = webAddress(details.verifyAt)
  const where = verifyAt === undefined ? 'in the Astrale Console' : `at ${verifyAt}`
  const name = origin === undefined ? 'this origin' : outsideText(origin, 253)
  return new RegistryError(
    'REGISTRY_ORIGIN_NOT_PROVEN',
    `Admin refuses ${name} until it is proven: ${missingProof(error, reason, where)}`,
    {
      ...(origin === undefined ? {} : { origin }),
      ...(reason === undefined ? {} : { reason }),
      ...(verifyAt === undefined ? {} : { verifyAt }),
    },
    { cause: error },
  )
}

function missingProof(error: ResponseError, reason: string | undefined, where: string): string {
  switch (reason) {
    case 'no-verified-domain':
      return `no verified domain covers it. An administrator of your organization verifies it, or a parent of it, ${where}.`
    case 'not-organization-administrator':
      return `the verified domain that covers it belongs to an organization this identity does not administer. Claim it as one of its administrators (--as), who manage its domains ${where}.`
    case 'operator-domain':
      return `an Astrale operator recorded the domain that covers it, for no organization. Ask Astrale to give that domain to your organization, whose domains are ${where}.`
    case 'proof-lost':
      return `the organization of this Domain no longer holds the verified domain that decides for it. An administrator of that organization verifies that domain again, or a more specific one, ${where}.`
    default: {
      const named = reason === undefined ? '' : ` (${outsideText(reason, MAXIMUM_REASON)})`
      return `${outsideText(error.message, 160)}${named} Domains are verified ${where}.`
    }
  }
}

/**
 * A refusal Admin declares and this CLI does not know, such as one a later Admin adds: Admin's own
 * code, reason and message, never a rerun, which nothing here says can help.
 */
function refusedByAdmin(
  error: ResponseError,
  reason: NonNullable<ResponseError['reason']>,
): RegistryError {
  const { code, details } = reason
  const why = (details as Readonly<Record<string, unknown>>).reason
  const named = typeof why === 'string' ? ` (${outsideText(why, MAXIMUM_REASON)})` : ''
  return new RegistryError(
    'REGISTRY_REFUSED',
    `Admin refused: ${code}${named}: ${outsideText(error.message, 250)}`,
    { status: error.code, refusal: { code, message: error.message, details } },
    { cause: error },
  )
}

/** The longest reason of Admin a message names; the SDK prints 500 characters of a message. */
const MAXIMUM_REASON = 64

const NAMESPACES = new Intl.ListFormat('en-GB').format(ASTRALE_NAMESPACES)

/** Text written outside this CLI, on one line of a terminal: no control character, bounded. */
function outsideText(text: string, maximum: number): string {
  const line = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return line.length > maximum ? `${line.slice(0, maximum - 1)}…` : line
}

/** An address of Admin a person can open, or `undefined` when it is not one. */
function webAddress(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 160 || !URL.canParse(input)) return undefined
  const url = new URL(input)
  return url.protocol === 'https:' ? url.href : undefined
}

/**
 * A Kernel server-side refusal. On a change it is one of two cases: nothing changed (the call was
 * declared undispatched, or the Kernel refused the commit before sending it), or the outcome is
 * unknown (the Kernel could not report the commit's outcome to Admin, or Admin passed on a refusal
 * it met after its commit), which only a rerun settles. A read may be retried on 5001.
 */
function serverFailure(error: ResponseError, action: RegistryAction): RegistryError {
  const reason = error.reason?.code
  const status = { status: error.code, ...(reason === undefined ? {} : { reason }) }
  if (action === 'read') {
    return error.code === BACKEND_UNAVAILABLE
      ? new RegistryError(
          'REGISTRY_UNAVAILABLE',
          'Admin cannot answer now; rerun the same command.',
          { ...status, retryable: true },
          { cause: error },
        )
      : unavailable(error)
  }
  if (
    undispatched(error, REGISTRY_FUNCTION) ||
    (!sentAgain(error, REGISTRY_FUNCTION) &&
      error.code === BACKEND_UNAVAILABLE &&
      NOT_SUBMITTED_REASONS.has(reason ?? ''))
  ) {
    return new RegistryError(
      'REGISTRY_UNAVAILABLE',
      'Admin could not make the change now; nothing changed. Rerun the same command.',
      { ...status, retryable: true },
      { cause: error },
    )
  }
  return new RegistryError(
    'REGISTRY_UNAVAILABLE',
    `Admin failed (${error.code}); ${MAY_HAVE_APPLIED}`,
    { ...status, delivery: 'unknown', retryable: true },
    { cause: error },
  )
}

function unavailable(error: ResponseError, reason?: string): RegistryError {
  return new RegistryError(
    'REGISTRY_UNAVAILABLE',
    `Admin did not give a usable answer (${error.code}).`,
    {
      status: error.code,
      ...(reason !== undefined
        ? { reason }
        : error.reason === undefined
          ? {}
          : { reason: error.reason.code }),
    },
    { cause: error },
  )
}

function pick(
  details: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(keys.filter((key) => key in details).map((key) => [key, details[key]]))
}

/** The CT29 error document every registry command prints on stdout in machine mode. */
export interface RegistryErrorDocument {
  readonly error: {
    readonly code: string
    readonly message: string
    readonly details?: Readonly<Record<string, unknown>>
  }
}

/** The refusal a registry command composes for its caller: a CLI error keeps only its hint. */
export function registryErrorDocument(error: AstraleError): RegistryErrorDocument {
  const details =
    error instanceof RegistryError
      ? error.details
      : error.hint === undefined
        ? undefined
        : Object.freeze({ hint: error.hint })
  return Object.freeze({
    error: Object.freeze({
      code: error.code,
      message: error.message,
      ...(details === undefined ? {} : { details }),
    }),
  })
}
