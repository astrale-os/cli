import { ResponseError, TransportError } from '@astrale-os/sdk/client'

import { sentAgain, undispatched } from '../../connection/reasons'
import { AstraleError } from '../../errors'
import { publicationFromAdmin } from './decode'
import { RegistryError, type RegistryErrorCode } from './model'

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

/** What a registry command does: a claim is a change with its own refusals. */
type RegistryAction = 'read' | 'change' | 'claim'

/** What is known of the Functions of Admin a registry command calls. */
const REGISTRY_FUNCTION = { plain: true } as const

const MAY_HAVE_APPLIED = 'the change may have applied. Rerun the same command: it is idempotent.'

/**
 * Translate one failure of a registry read or change into the CT29 vocabulary. Admin's declared
 * refusals (CT27, as Admin's one `Domain` registry ships them) keep their details; Kernel protocol refusals keep their
 * numeric code in `details.status`. CLI errors (target, credential, input, local files) pass
 * through unchanged. Rerunning a command after REGISTRY_UNAVAILABLE is always safe; it can help
 * only when `details.retryable` is true.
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
        'Origins under astrale.ai are registered by Astrale operators.',
        pick(details, ['origin']),
        options,
      )
    case 'DOMAIN_CONFLICT':
      if (details.reason === 'registered-to-another-administrator')
        return new RegistryError(
          'REGISTRY_ORIGIN_CLAIMED',
          'Another account administers the Domain of this origin; one of its administrators grants access.',
          {},
          options,
        )
      // `changed-concurrently`, the only reason `publish`, `yank` and `unyank` throw: a
      // concurrent change failed the one guarded commit, nothing changed and a rerun decides again.
      return new RegistryError(
        'REGISTRY_UNAVAILABLE',
        'Admin could not complete the change now; rerun the same command.',
        { retryable: true, ...pick(details, ['reason']) },
        options,
      )
    default:
      break
  }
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
