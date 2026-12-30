import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'

import { AstraleError } from '../../errors'
import { refreshIdentityProfile } from '../../identity/registry'
import { withFileLock } from '../../state/index'
import { isManagedRoute, orgIdForAudience } from '../instance/bookmarks'
import { fetchOrgHint } from '../meta'
import {
  accessTokenForAudience,
  currentHome,
  decodeTokenClaims,
  classifyRefreshFailure,
  IdpAudienceMismatchError,
  IdpInstanceUnknownError,
  idpSessionPath,
  idpSessionPathIn,
  IdpSessionMissingError,
  IdpSessionNoRefreshTokenError,
  OAuthTokenError,
  readIdpSession,
  readIdpSessionIn,
  refreshSession,
  type IdpSession,
  type RefreshedSession,
} from './provider'

/**
 * The session is a copy of one another CLI home still holds. Its cached access tokens remain
 * usable, but its refresh token is the owner's: refreshing it here would sign the owner out.
 */
export class IdpSessionCopiedError extends AstraleError {
  readonly identityName: string
  readonly owner: string

  constructor(identityName: string, owner: string) {
    super(
      'IDP_SESSION_COPIED',
      `The IdP session for "${identityName}" is a copy of the one in the CLI home ${owner}. ` +
        'Refreshing it here would sign that home out: each refresh token works only once.',
      `Run the command from that home, or sign this home in: astrale auth login --name ${identityName}`,
    )
    this.name = 'IdpSessionCopiedError'
    this.identityName = identityName
    this.owner = owner
  }
}

type EnsureFreshSessionOptions = {
  audience?: string
  organizationId?: string
  /** Minimum source-token lifetime required before the caller starts its operation. */
  minimumRemainingSeconds?: number
  /**
   * Org-hint resolver, consulted only when a refresh actually happens.
   * Defaults to `fetchOrgHint`; injectable for tests.
   */
  resolveOrganizationId?: (audience: string) => Promise<string | undefined>
}

export function idpSessionLockPath(identityName: string): string {
  // Lives next to the session file; listIdpSessions only picks up *.json.
  return `${idpSessionPath(identityName)}.lock`
}

/**
 * Return a session holding a fresh access token for `audience`, refreshing it
 * if needed. This is the ONLY correct way to refresh: WorkOS refresh tokens
 * are single-use, so two processes refreshing concurrently burn the same
 * token — the loser's `invalid_grant` can revoke the whole upstream session.
 * All refreshes therefore serialize on a per-identity file lock, and waiters
 * re-read the rotated session instead of re-exchanging.
 *
 * `IdpAudienceMismatchError` propagates verbatim (the session is healthy; the
 * IdP just won't mint that audience).
 */
export async function ensureFreshSession(
  identityName: string,
  opts: EnsureFreshSessionOptions = {},
): Promise<IdpSession> {
  const minimumRemainingMs = minimumLifetimeMs(opts.minimumRemainingSeconds)
  const session = await readIdpSession(identityName)
  if (!session) throw new IdpSessionMissingError(identityName)
  if (sessionServes(session, opts.audience, minimumRemainingMs, opts.organizationId)) return session
  if (!session.refresh_token) throw new IdpSessionNoRefreshTokenError(identityName)

  const lock = idpSessionLockPath(identityName)
  const refreshed = await withFileLock<RefreshedSession>(lock, async () => {
    // Re-read under the lock: a process that held the lock before us may have
    // already rotated the session — using its result is the whole point.
    const current = await readIdpSession(identityName)
    if (!current) throw new IdpSessionMissingError(identityName)
    if (sessionServes(current, opts.audience, minimumRemainingMs, opts.organizationId))
      return { session: current }
    // The lock serializes refreshes within this home only; a copy must not race its owner.
    await refuseCopiedSession(identityName, current)

    // Org resolution order: explicit > bookmarked-at-create > router lookup.
    const bookmarkOrg =
      opts.organizationId ?? (opts.audience ? await orgIdForAudience(opts.audience) : undefined)
    const organizationId =
      bookmarkOrg ??
      (opts.audience
        ? await (opts.resolveOrganizationId ?? fetchOrgHint)(opts.audience)
        : undefined)
    try {
      const refreshed = await refreshSession(identityName, current, {
        audience: opts.audience,
        organizationId,
      })
      if (
        opts.organizationId &&
        !sessionServes(refreshed.session, opts.audience, minimumRemainingMs, opts.organizationId)
      )
        throw new AstraleError(
          'IDP_ORGANIZATION_UNSERVED',
          'IdP did not issue a usable token for the required organization.',
        )
      return refreshed
    } catch (e) {
      // A bookmarked org can go stale (instance deleted/recreated elsewhere).
      // On an org rejection, retry once with the router's view and let the
      // bookmark heal on the next `instance create`.
      if (
        bookmarkOrg &&
        !opts.organizationId &&
        opts.audience &&
        classifyRefreshFailure(e) === 'org-rejected'
      ) {
        const routerOrg = await (opts.resolveOrganizationId ?? fetchOrgHint)(opts.audience)
        if (routerOrg && routerOrg !== bookmarkOrg) {
          return await refreshSession(identityName, current, {
            audience: opts.audience,
            organizationId: routerOrg,
          })
        }
      }
      // A host that did not answer the lookup left the session's previous organization in the
      // request, so the IdP minted that organization's audience. Ask the host once more, and
      // continue from the rotated session: the refresh above consumed `current`'s token.
      if (organizationId === undefined && opts.audience && e instanceof IdpAudienceMismatchError) {
        const hostOrg = await (opts.resolveOrganizationId ?? fetchOrgHint)(opts.audience)
        const rotated = hostOrg === undefined ? null : await readIdpSession(identityName)
        if (rotated)
          return await refreshSession(identityName, rotated, {
            audience: opts.audience,
            organizationId: hostOrg,
          })
        if (hostOrg === undefined && isManagedRoute(opts.audience))
          throw new IdpInstanceUnknownError(opts.audience, e.actual)
      }
      const rescued = await rescueAfterInvalidGrant(
        identityName,
        current,
        opts.audience,
        minimumRemainingMs,
        opts.organizationId,
        e,
      )
      if (rescued) return { session: rescued }
      throw e
    }
  })
  // The account profile belongs to the identity registry: recorded once the session lock is free,
  // and only shown, so failing to record it never fails the refresh.
  if (refreshed.profile) {
    const { issuer, subject } = refreshed.session
    await refreshIdentityProfile(identityName, { issuer, subject }, refreshed.profile).catch(
      () => undefined,
    )
  }
  return refreshed.session
}

/**
 * Refuse to refresh a session another CLI home still holds. A copy (another `ASTRALE_HOME` built
 * from this one's files) shares the owner's refresh token but not its lock: the first home to
 * refresh strands the other, whose next refresh fails with "Refresh token already exchanged". A
 * copy whose owner no longer holds that sign-in (moved home, logout, new login) adopts it.
 */
async function refuseCopiedSession(identityName: string, session: IdpSession): Promise<void> {
  const owner = session.home
  if (owner === undefined || owner === (await currentHome())) return
  // A home sharing the owner's session directory (a mount, a symlink) shares its lock: no copy.
  if (await sameDirectory(idpSessionPathIn(owner, identityName), idpSessionPath(identityName)))
    return
  // Unreadable or undecodable: the owner may still hold it, so the copy stays read-only.
  const original = await readIdpSessionIn(owner, identityName).catch(() => session)
  if (original !== null && sameSignIn(original, session))
    throw new IdpSessionCopiedError(identityName, owner)
}

/** Whether two session files live in one directory, where their lock and atomic writes meet. */
async function sameDirectory(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([stat(dirname(a)), stat(dirname(b))]).catch(() => [])
  return x !== undefined && y !== undefined && x.dev === y.dev && x.ino === y.ino
}

/** Same user at the same IdP, and the same IdP session when both name one. */
function sameSignIn(a: IdpSession, b: IdpSession): boolean {
  const sid = (session: IdpSession) => session.claims?.sid
  return (
    a.issuer === b.issuer &&
    a.subject === b.subject &&
    (sid(a) === undefined || sid(b) === undefined || sid(a) === sid(b))
  )
}

/**
 * Last-resort race recovery: an `invalid_grant` ("refresh token already
 * exchanged") can mean a non-locking process — an older CLI build, or a
 * stale-lock takeover window — won the exchange and saved the rotated
 * session. If the file changed since we read it and now serves the audience,
 * use it instead of declaring the session dead.
 */
async function rescueAfterInvalidGrant(
  identityName: string,
  seen: IdpSession,
  audience: string | undefined,
  minimumRemainingMs: number,
  organizationId: string | undefined,
  error: unknown,
): Promise<IdpSession | undefined> {
  if (!(error instanceof OAuthTokenError) || error.oauthCode !== 'invalid_grant') return undefined
  const latest = await readIdpSession(identityName).catch(() => null)
  if (!latest || latest.updatedAt === seen.updatedAt) return undefined
  if (!sessionServes(latest, audience, minimumRemainingMs, organizationId)) return undefined
  return latest
}

/** Explicit target organization is part of the requested session, including cache and rescue hits. */
function sessionServes(
  session: IdpSession,
  audience: string | undefined,
  minimumRemainingMs: number,
  organizationId?: string,
): boolean {
  const token = accessTokenForAudience(session, audience, minimumRemainingMs)
  return (
    token !== undefined &&
    (organizationId === undefined || decodeTokenClaims(token)?.org_id === organizationId)
  )
}

function minimumLifetimeMs(input: number | undefined): number {
  const seconds = input ?? 60
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    seconds > Math.floor(Number.MAX_SAFE_INTEGER / 1_000)
  ) {
    throw new TypeError('IdP session minimum lifetime must be a positive safe integer.')
  }
  return seconds * 1_000
}
