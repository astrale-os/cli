/**
 * Which WorkOS organization a browser sign-in names, so that a person already signed in to AuthKit
 * comes back without a click and nobody picks an organization, an answer the CLI does not use.
 *
 * An account of two organizations or more belongs to the shared one: naming it skips the picker. An
 * account of one or none does not: naming it makes AuthKit ask for the sign-in again, and naming none
 * brings the person straight back. AuthKit never tells beforehand, so a cookie of the browser, on
 * 127.0.0.1, keeps what its last sign-in showed. An account of several that the Admin has not added
 * yet never comes back from a sign-in that names the shared one: after two, the next names none. The cookie
 * holds no identity and decides no access; any local page may read it. The MCP server does the same
 * (`mcp/src/auth/sign-in-organization.ts`).
 */

const COOKIE = 'astrale-cli-sign-in'
/** The last account to sign in here is not in the shared organization. */
const OUTSIDE = 'outside'
/** How many sign-ins naming the shared organization left in a row without coming back; the last, when (ms). */
const LEFT = /^left\.(\d)\.(\d{1,16})$/u
/** One may be a closed tab; after two, naming the organization is what blocks. */
const STUCK_AFTER = 2
const OUTSIDE_SECONDS = 365 * 24 * 60 * 60
const LEFT_SECONDS = 60 * 60
/** A sign-in begun this soon after another is a double click, not one that never came back. */
const STUCK_AFTER_MS = 5_000

/** Whether the sign-in about to leave names the shared organization. */
export function namesSharedOrganization(
  cookies: string | undefined,
  /** The sign-in page is shown to any account: what the last one was says nothing. */
  again: boolean,
): boolean {
  if (kept(cookies) === OUTSIDE) return again
  const { times, doubleClick } = left(cookies)
  return times < STUCK_AFTER || doubleClick
}

/** Records a sign-in that leaves naming the shared organization. */
export function leftCookie(cookies: string | undefined): string {
  const { times, doubleClick } = left(cookies)
  return cookie(`left.${doubleClick ? times : times + 1}.${Date.now()}`, LEFT_SECONDS)
}

export function returnedCookie(inShared: boolean): string {
  return inShared ? cookie('', 0) : cookie(OUTSIDE, OUTSIDE_SECONDS)
}

function kept(cookies: string | undefined): string | undefined {
  return cookies
    ?.split(';')
    .map((part) => part.trim().split('='))
    .find(([name]) => name === COOKIE)?.[1]
}

/** The sign-ins that did not come back, and whether one starting now is the last one's double click. */
function left(cookies: string | undefined): { times: number; doubleClick: boolean } {
  const [, times, at] = LEFT.exec(kept(cookies) ?? '') ?? []
  if (times === undefined) return { times: 0, doubleClick: false }
  return { times: Number(times), doubleClick: Date.now() - Number(at) <= STUCK_AFTER_MS }
}

/** 127.0.0.1 has no HTTPS: no `Secure`. */
function cookie(value: string, maxAge: number): string {
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`
}
