import type { InstanceRootToken } from '../../admin/instance/model'
import type { AdminConnectionOptions } from '../../connection'

import { acceptInstanceRootToken, retrieveRootToken } from '../../admin/instance/root-token'
import { withAdminClientSession } from '../../connection'
import { resolveCredential } from '../../connection/auth'
import { resolveTimeoutMs } from '../../connection/session'
import { AstraleError } from '../../errors'
import { getDefault, getIdentity, readIdentities } from '../../identity/registry'
import { ADMIN_INSTANCE_CACHE } from '../../state/admin-instances'
import { fetchWithCaFile } from '../ca-fetch'
import { readConfig } from '../config'
import { remainingCredentialLifetimeSeconds } from '../credential-lifetime'
import { decodeTokenClaims } from '../idp/provider'
import { kernelKey } from './ownership'
import { resolveAdminTarget } from './target'

/** Served by the Admin Worker at the Admin Domain issuer's origin. */
const ROOT_TOKEN_PATH = '/v1/root-token'
/** What the sign-in must still live: the request, and the time Admin takes to answer it. */
const SIGN_IN_SECONDS = 150
/** The subject of a person's WorkOS sign-in; a service account has another. */
const WORKOS_USER = /^user_/u

type Fetch = (input: URL, init: RequestInit) => Promise<Response>

/** Admin, the account that asks it, and that account's sign-in for Admin's own Kernel. */
interface Asking {
  /** The Admin Domain issuer, whose origin alone receives the sign-in. */
  readonly domainIssuer: string
  /** The Kernel Admin itself runs on. */
  readonly adminKernel: string
  readonly identity: { readonly name: string; readonly source?: string; readonly subject: string }
  readonly signIn: (minimumRemainingSeconds: number) => Promise<string>
  readonly fetch: Fetch
}

/**
 * The account `--root` asks Admin with: the one `--as` names, else the signed-in one the Instance's
 * bookmark names, else the one a command without `--as` uses on Admin. A key the bookmark names is
 * no account of Admin: an earlier CLI saved the Instance's own root there.
 */
export async function rootAccount(
  options: AdminConnectionOptions,
  bookmarked?: string,
): Promise<string> {
  if (options.as !== undefined) return options.as
  if (bookmarked !== undefined) {
    const { identities } = await readIdentities()
    if (Object.hasOwn(identities, bookmarked) && identities[bookmarked]!.source === 'idp') {
      return bookmarked
    }
  }
  const admin = await resolveAdminTarget(options, await readConfig())
  return admin.defaultIdentity ?? (await getDefault()).name
}

/**
 * A short-lived root token of the Admin Instance whose Kernel issuer is `kernel`. Admin issues it
 * only while the caller owns that Instance, so every renewal re-checks ownership. `instance` tells
 * its id, and is asked only when the Admin call needs it: the route finds the Instance by itself.
 */
export function retrieveInstanceRootToken(
  options: AdminConnectionOptions,
  kernel: string,
  instance: () => Promise<string>,
): Promise<InstanceRootToken> {
  return requestRootToken(options, kernel, async () => {
    const id = await instance()
    return withAdminClientSession(options, ({ session }) => retrieveRootToken(session, id))
  })
}

/**
 * The id of the Instance that serves `kernel` in the selected Admin, as an earlier command read it.
 * It is no proof of anything: Admin decides who gets a token, and for which Instance.
 */
export async function rememberedInstance(options: AdminConnectionOptions, kernel: string) {
  const admin = (await resolveAdminTarget(options, await readConfig())).kernelIssuer
  return {
    id: await ADMIN_INSTANCE_CACHE.get(admin, kernel),
    /** Keep the id read now, or forget the one kept. Failing to only costs a later lookup. */
    keep: (id: string | undefined) =>
      ADMIN_INSTANCE_CACHE.set(admin, kernel, id).catch(() => undefined),
  }
}

/**
 * The root token of the Instance whose Kernel is `kernel`, asked of Admin with the person's own
 * sign-in. `byMethod` asks it as an Admin call instead: for an account without such a sign-in, a
 * Kernel the route cannot name, an Admin that does not serve the route (404), and Admin's own
 * Instance, which operators administer and nobody owns. Any other refusal stands.
 */
export async function requestRootToken(
  options: AdminConnectionOptions,
  kernel: string,
  byMethod: () => Promise<InstanceRootToken>,
  asking: (options: AdminConnectionOptions) => Promise<Asking> = askingAdmin,
): Promise<InstanceRootToken> {
  const instance = new URL(kernel)
  if (instance.protocol !== 'https:' || instance.href !== `${instance.origin}/api`) {
    return byMethod()
  }
  const { domainIssuer, adminKernel, identity, signIn, fetch } = await asking(options)
  if (kernelKey(kernel) === kernelKey(adminKernel)) return byMethod()
  if (identity.source !== 'idp' || !WORKOS_USER.test(identity.subject)) return byMethod()
  const endpoint = rootTokenEndpoint(domainIssuer)
  const ask = async (token: string): Promise<Answer> => {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        // Never followed: the sign-in goes to Admin alone.
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(resolveTimeoutMs(options.timeout)),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ instanceOrigin: instance.origin }),
      })
      return { status: response.status, body: await response.json().catch(() => undefined) }
    } catch (cause) {
      throw refused(
        kernel,
        `Admin at ${endpoint.origin} did not answer`,
        'Check the network, then retry.',
        { cause },
      )
    }
  }
  const token = await signIn(SIGN_IN_SECONDS)
  let answer = await ask(token)
  const expiresAt = decodeTokenClaims(token)?.exp
  if (codeOf(answer) === 'PROOF_USED' && typeof expiresAt === 'number') {
    // One sign-in token opens an Instance a few times only: ask for a newer one, once.
    answer = await ask(await signIn(Math.max(1, remainingCredentialLifetimeSeconds(expiresAt) + 1)))
  }
  if (answer.status === 404) return byMethod()
  if (answer.status !== 200) throw refusal(kernel, answer, identity.name)
  return acceptInstanceRootToken(answer.body)
}

interface Answer {
  readonly status: number
  readonly body: unknown
}

async function askingAdmin(options: AdminConnectionOptions): Promise<Asking> {
  const config = await readConfig()
  const admin = await resolveAdminTarget(options, config)
  const name = options.as ?? admin.defaultIdentity
  const identity = name === undefined ? await getDefault() : { ...(await getIdentity(name)), name }
  return {
    domainIssuer: admin.domainIssuer,
    adminKernel: admin.kernelIssuer,
    identity,
    signIn: (minimumRemainingSeconds) =>
      resolveCredential({ as: identity.name, minimumRemainingSeconds }, config, admin.kernelIssuer),
    fetch: admin.caFile === undefined ? globalThis.fetch : fetchWithCaFile(admin.caFile),
  }
}

function rootTokenEndpoint(domainIssuer: string): URL {
  const { protocol, hostname, origin } = new URL(domainIssuer)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  if (protocol !== 'https:' && !(local && protocol === 'http:')) {
    throw new AstraleError(
      'ROOT_ACCESS_REFUSED',
      `The Admin Domain issuer ${domainIssuer} is not an https origin: your sign-in was not sent to it.`,
      'Check the configured Admin target (`--domain-issuer`, or `admin` in the CLI config).',
    )
  }
  return new URL(ROOT_TOKEN_PATH, origin)
}

function codeOf({ body }: Answer): string | undefined {
  const code = (body as { readonly code?: unknown } | null | undefined)?.code
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(code) ? code : undefined
}

const OTHER_ACCOUNT =
  '--as <identity> names the account to ask Admin with (`astrale identity list`).'

/** What Admin refused, by its code, in words; any other code reads by its HTTP status. */
const REFUSALS: Readonly<Record<string, readonly [why: string, hint: string]>> = {
  NOT_INSTANCE_OWNER: ['this account does not own the instance', OTHER_ACCOUNT],
  NOT_A_CLIENT: [
    'this account is suspended, or is no client of Astrale any more',
    'Ask an administrator of Astrale.',
  ],
  NOT_INSTANCE_ADMIN: ['this account does not administer the instance', OTHER_ACCOUNT],
  LIMIT_REACHED: ['too many root tokens were asked for', 'Wait, an hour at most, then retry.'],
  PROOF_USED: [
    'this sign-in was already used too many times for the instance',
    'Wait a few minutes, or run `astrale auth login`, then retry.',
  ],
}

function refusal(kernel: string, answer: Answer, account: string): AstraleError {
  const { status } = answer
  const code = codeOf(answer)
  const [why, hint] =
    (code !== undefined && Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : undefined) ??
    (status === 401
      ? ['it does not accept this sign-in', `Run \`astrale auth login\` again. ${OTHER_ACCOUNT}`]
      : status >= 300 && status < 400
        ? ['it answered with a redirect, which is not followed', 'Check the Admin target.']
        : status >= 500
          ? ['it cannot issue root tokens right now', 'Retry in a moment.']
          : ['it refused the request', OTHER_ACCOUNT])
  const error = refused(
    kernel,
    `${why} (${code ?? `HTTP ${status}`})`,
    `Admin was asked as ${account}. ${hint}`,
  )
  error.details = { status, ...(code === undefined ? {} : { code }) }
  return error
}

function refused(kernel: string, why: string, hint: string, options?: ErrorOptions): AstraleError {
  return new AstraleError(
    'ROOT_ACCESS_REFUSED',
    `Admin did not give root access to ${kernel}: ${why}.`,
    `This request was not sent to the instance. ${hint}`,
    options,
  )
}
