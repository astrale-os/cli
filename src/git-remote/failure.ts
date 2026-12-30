import { NodeUnavailableError, ResponseError } from '@astrale-os/sdk/client'

import { AstraleError } from '../errors'

/** Most bytes one push or fetch request may carry: what `gitReceivePack` admits per request. */
export const MAXIMUM_GIT_REQUEST_BYTES = 64 * 1024 * 1024

/** Kernel protocol error codes (`@astrale-os/kernel-protocol` CODES) the helper words itself. */
const AUTH_MISSING = 2001
const AUTH_INVALID = 2002
const AUTH_EXPIRED = 2003
const ACCESS_DENIED = 2004
const METHOD_NOT_FOUND = 3001
const NOT_FOUND = 3002
const LIMIT_EXCEEDED = 4003
const OUTCOME_UNKNOWN = 5002

/** Local codes that mean the CLI holds no usable sign-in for the instance. */
const SIGNED_OUT_CODES = new Set([
  'NO_IDENTITY',
  'AUTH_ERROR',
  'IDP_SESSION_EXPIRED',
  'TOKEN_EXCHANGE_SOURCE_INVALID',
  'TOKEN_EXCHANGE_SOURCE_EXPIRED',
])

/** The reasons of a missing Domain: the Kernel's own (code 1003), and the one of a Function. */
const NOT_INSTALLED_REASONS = new Set(['SCHEMA_NOT_FOUND', 'DOMAIN_NOT_INSTALLED'])

export type GitFailureKind =
  | 'signed-out'
  | 'no-access'
  | 'not-found'
  | 'not-installed'
  | 'storage-unavailable'
  | 'github-access'
  | 'github-read-only'
  | 'github-unavailable'
  | 'too-large'
  | 'too-slow'
  | 'invalid-url'
  | 'unavailable'

/** A failure worded for a person running git: what happened and what to do next. */
export class GitRemoteFailure extends AstraleError {
  readonly kind: GitFailureKind

  constructor(kind: GitFailureKind, message: string, options?: ErrorOptions) {
    super(`GIT_${kind.toUpperCase().replaceAll('-', '_')}`, message, undefined, options)
    this.kind = kind
  }
}

export interface FailureContext {
  /** The instance, as in the Git URL: `https://<instance>`. */
  readonly instanceUrl: string
  /** The repository path after the instance. */
  readonly path: string
  readonly service?: 'upload-pack' | 'receive-pack'
  /** A push reads the refs (`advertise`), then sends its pack (`exchange`). */
  readonly phase?: 'advertise' | 'exchange'
  /** The account the request ran as, as a person recognizes it. */
  readonly account?: string
}

/** The account in a message: its name when known, so a person sees a wrong one at once. */
function accountOf(context: FailureContext): string {
  return context.account === undefined ? 'your account' : `your account (${context.account})`
}

function host(instanceUrl: string): string {
  return instanceUrl.replace(/^https?:\/\//iu, '')
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function signedOut(context: FailureContext, cause?: unknown): GitRemoteFailure {
  return new GitRemoteFailure(
    'signed-out',
    `You are not signed in to ${host(context.instanceUrl)}. Run \`astrale auth login\`, then try again.`,
    { cause },
  )
}

/** The caller may not, or not to push: whoever administers the repository shares it. */
export function noAccess(context: FailureContext, cause?: unknown): GitRemoteFailure {
  const [action, purpose] =
    context.service === 'receive-pack' ? ['push to', ' for writing'] : ['read', '']
  return new GitRemoteFailure(
    'no-access',
    `${capitalized(accountOf(context))} cannot ${action} this repository on ${host(context.instanceUrl)}. Ask someone who administers it to share it with you${purpose}.`,
    { cause },
  )
}

export function notFound(context: FailureContext, cause?: unknown): GitRemoteFailure {
  return new GitRemoteFailure(
    'not-found',
    `Repository not found, or ${accountOf(context)} cannot see it: ${context.path} on ${host(context.instanceUrl)}. If it exists, ask someone who administers it to share it with you; for the instance's Domains, ask an administrator of the instance for the Studio's builder role. Otherwise check the URL; \`astrale repo clone\` finds the repository of the instance's Domains. The Studio creates that \`domains\` repository the first time a builder opens it: open https://${host(context.instanceUrl)}/builder once, then try again.`,
    { cause },
  )
}

/** The Repositories Domain is not installed on the instance. */
export function notInstalled(context: FailureContext, cause?: unknown): GitRemoteFailure {
  return new GitRemoteFailure(
    'not-installed',
    `${host(context.instanceUrl)} has no Repositories app (repositories.astrale.app). A Dev instance comes with it and the Studio; on another instance, an administrator installs both, then opens https://${host(context.instanceUrl)}/builder once.`,
    { cause },
  )
}

/** The Repositories Domain answered, but its storage refused it: an operator must act. */
export function storageUnavailable(context: FailureContext, cause?: unknown): GitRemoteFailure {
  return new GitRemoteFailure(
    'storage-unavailable',
    `The Repositories app of ${host(context.instanceUrl)} cannot reach its storage right now. This is not your setup: tell the Astrale team, then try again.`,
    { cause },
  )
}

/**
 * The Repositories app reached for a repository that stays on GitHub, and says why it could not. Who
 * administers that repository on GitHub decides, not an administrator of the instance.
 */
function githubFailure(
  reason: string | undefined,
  context: FailureContext,
  cause: unknown,
): GitRemoteFailure | undefined {
  const instance = host(context.instanceUrl)
  switch (reason) {
    case 'GITHUB_ACCESS_LOST':
      return new GitRemoteFailure(
        'github-access',
        `${instance} has no access to this GitHub repository. Someone who administers it on GitHub gives the access at https://console.astrale.ai/github, then try again.`,
        { cause },
      )
    case 'GITHUB_READ_ONLY':
      return new GitRemoteFailure(
        'github-read-only',
        `${instance} can only read this GitHub repository: it was given for reading, or it is archived on GitHub. Someone who administers it on GitHub changes the access at https://console.astrale.ai/github.`,
        { cause },
      )
    case 'GITHUB_UNAVAILABLE':
      return new GitRemoteFailure(
        'github-unavailable',
        `GitHub does not answer ${instance} right now. This is not your setup: try again later.`,
        { cause },
      )
    default:
      return undefined
  }
}

/** The code of the reason a Kernel error carries, such as `DOMAIN_NOT_INSTALLED`. */
function reasonCode(error: unknown): string | undefined {
  const reason = (error as { reason?: { code?: unknown } } | undefined)?.reason
  return typeof reason?.code === 'string' ? reason.code : undefined
}

/**
 * Whether the Kernel knows no Class of the path read. The only path a git request or a clone reads
 * is the repository's, whose Classes come with the Repositories Domain.
 */
function classUnresolved(error: unknown): boolean {
  const reason = (error as { reason?: { details?: { issue?: unknown } } } | undefined)?.reason
  return reason?.details?.issue === 'QUERY_CLASS_UNRESOLVED'
}

export function tooLarge(context: FailureContext, cause?: unknown): GitRemoteFailure {
  return new GitRemoteFailure(
    'too-large',
    `This push is too large: one request carries at most ${MAXIMUM_GIT_REQUEST_BYTES / 1024 / 1024} MB. Push fewer commits at a time, or remove large files from the history.`,
    { cause },
  )
}

/** The credential ended while the pack was on its way: the refs were read with it just before. */
function tooSlow(context: FailureContext, cause: unknown): GitRemoteFailure {
  return new GitRemoteFailure(
    'too-slow',
    `This push took more than five minutes to reach ${host(context.instanceUrl)}, which refused it. Push fewer commits at a time, or from a faster connection.`,
    { cause },
  )
}

/** Nobody knows whether the push arrived. */
function pushUnconfirmed(context: FailureContext, cause: unknown): GitRemoteFailure {
  return new GitRemoteFailure(
    'unavailable',
    `${host(context.instanceUrl)} did not confirm this push, which may have arrived. Run \`git fetch\` and look for your commits before you push again. A push has five minutes: if yours is large, push fewer commits at a time.`,
    { cause },
  )
}

/** Whether the repository is not there: its Domain is not installed, or the node cannot be read. */
export function repositoryAbsent(error: unknown): boolean {
  const { kind } = gitFailure(error, { instanceUrl: '', path: '' })
  return kind === 'not-installed' || kind === 'not-found'
}

/** Word any failure of a git request: the helper prints this, never a stack. */
export function gitFailure(error: unknown, context: FailureContext): GitRemoteFailure {
  if (error instanceof GitRemoteFailure) return error
  if (error instanceof NodeUnavailableError) return notFound(context, error)
  const reason = reasonCode(error)
  if ((reason !== undefined && NOT_INSTALLED_REASONS.has(reason)) || classUnresolved(error))
    return notInstalled(context, error)
  if (reason === 'REPOSITORY_STORAGE_UNAVAILABLE') return storageUnavailable(context, error)
  if (reason === 'REPOSITORY_NOT_WRITABLE')
    return noAccess({ ...context, service: 'receive-pack' }, error)
  const github = githubFailure(reason, context, error)
  if (github !== undefined) return github
  if (error instanceof ResponseError) {
    switch (error.code as number) {
      case AUTH_MISSING:
      case AUTH_INVALID:
      case AUTH_EXPIRED:
        return context.service === 'receive-pack' && context.phase === 'exchange'
          ? tooSlow(context, error)
          : signedOut(context, error)
      case ACCESS_DENIED:
        return noAccess(context, error)
      case NOT_FOUND:
        return notFound(context, error)
      // The callable git's requests go through is unknown: the Domain itself is not installed.
      case METHOD_NOT_FOUND:
        return notInstalled(context, error)
      case LIMIT_EXCEEDED:
        return tooLarge(context, error)
      // What the Domain did of a push is not known, once its pack was sent.
      case OUTCOME_UNKNOWN:
        if (context.service === 'receive-pack' && context.phase === 'exchange')
          return pushUnconfirmed(context, error)
    }
  }
  if (error instanceof AstraleError) {
    if (error.code === 'GIT_URL_INVALID') {
      return new GitRemoteFailure('invalid-url', `${error.message} ${error.hint ?? ''}`.trim(), {
        cause: error,
      })
    }
    if (SIGNED_OUT_CODES.has(error.code) || /astrale (auth )?login/u.test(error.hint ?? '')) {
      return signedOut(context, error)
    }
    if (error.code === 'DOMAIN_NOT_INSTALLED') return notInstalled(context, error)
  }
  const message = error instanceof Error ? error.message : String(error)
  if (/astrale (auth )?login|not signed in|no default identity/iu.test(message)) {
    return signedOut(context, error)
  }
  // The connection was lost, or the wait was over, once the pack was on its way.
  if (
    !(error instanceof ResponseError) &&
    context.service === 'receive-pack' &&
    context.phase === 'exchange'
  )
    return pushUnconfirmed(context, error)
  return new GitRemoteFailure(
    'unavailable',
    `Astrale could not reach the repository on ${host(context.instanceUrl)}: ${message}`,
    { cause: error },
  )
}
