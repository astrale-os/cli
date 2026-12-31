import type { AddressInfo } from 'node:net'

import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'

import { AstraleError } from '../../errors'
import { openUrl } from '../proc'
import { canPrompt, type PromptGate } from '../terminal/interactive'
import { log, withSpinner } from '../terminal/log'
import { leftCookie, namesSharedOrganization, returnedCookie } from './browser-organization'
import { failedPage, otherAccountPage, PAGE_HEADERS, resultPage, signedInPage } from './pages'
import {
  decodeTokenClaims,
  normalizeTokenResponse,
  post,
  tokenResponseFrom,
  type IdpConfig,
  type TokenResponse,
} from './provider'

/** Long enough for a password, a second factor and an email code; the port closes after it. */
const WAIT_MS = 10 * 60_000
const CALLBACK_PATH = '/callback'

/**
 * May the browser that signs in reach a port of this machine? Only a terminal a person sits at: a
 * remote shell, a container or an agent keeps the device flow, whose link opens anywhere.
 */
export function browserIsLocal(
  gate: PromptGate = {},
  platform: NodeJS.Platform = process.platform,
): boolean {
  const env = gate.env ?? process.env
  if (!canPrompt(gate)) return false
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return false
  if (env.REMOTE_CONTAINERS || env.CODESPACES || env.WSL_DISTRO_NAME) return false
  return platform !== 'linux' || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
}

export type LoopbackOptions = {
  readonly clientId: string
  /** The account the sign-in page fills in. */
  readonly loginHint?: string
  /**
   * Whether the account that signed in is the expected one. The browser is first taken as it is: one
   * already signed in as that account returns without a click. Any other account is dropped, and the
   * same tab goes on to the sign-in page, once.
   */
  readonly accepts?: (token: TokenResponse) => boolean
  /** Show the sign-in page at once: the person is to choose an account, whoever the browser is. */
  readonly signInAgain?: boolean
  /** The organization shared by the accounts of several (`browser-organization.ts`). */
  readonly organizationId?: string
  readonly open?: (url: string) => void
  readonly waitMs?: number
}

/**
 * Sign in through the browser of this machine: authorization code with PKCE, answered on a port of
 * 127.0.0.1 open only for this sign-in. Unlike the device flow, the request names the account it
 * expects. The caller still checks which account came back.
 */
export async function signInThroughBrowser(
  idp: IdpConfig,
  options: LoopbackOptions,
): Promise<TokenResponse> {
  const endpoint = idp.metadata.authorization_endpoint
  if (!endpoint) {
    throw new AstraleError(
      'IDP_BROWSER_FLOW_UNSUPPORTED',
      `IdP "${idp.name}" does not advertise authorization_endpoint.`,
      'Run the command again with --device.',
    )
  }
  const waitMs = options.waitMs ?? WAIT_MS
  const shared = options.organizationId
  const attemptOf = (again: boolean): Attempt => ({
    state: randomBytes(32).toString('base64url'),
    verifier: randomBytes(32).toString('base64url'),
    again,
  })
  let attempt = attemptOf(options.signInAgain === true)
  let named = false

  /** Where the browser goes for this attempt, and what it keeps meanwhile. */
  const leave = (cookies: string | undefined): Leave => {
    named = shared !== undefined && namesSharedOrganization(cookies, attempt.again)
    const url = new URL(endpoint)
    const parameters: Record<string, string | undefined> = {
      client_id: options.clientId,
      response_type: 'code',
      provider: 'authkit',
      redirect_uri: callback.redirectUri,
      state: attempt.state,
      code_challenge: createHash('sha256').update(attempt.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      login_hint: options.loginHint,
      prompt: attempt.again ? 'login' : undefined,
      organization_id: named ? shared : undefined,
    }
    for (const [name, value] of Object.entries(parameters))
      if (value !== undefined) url.searchParams.set(name, value)
    return { location: url.href, ...(named ? { cookie: leftCookie(cookies) } : {}) }
  }
  const callback = await listen(leave)

  const authenticate = async (grant: Record<string, string>): Promise<TokenResponse> =>
    normalizeTokenResponse(
      await tokenResponseFrom(
        await fetch(
          idp.metadata.token_endpoint,
          post(new URLSearchParams({ client_id: options.clientId, ...grant }), idp),
        ),
      ),
    )
  /**
   * The cookie for the next sign-in, and the session to keep. A sign-in that named no organization
   * asks for the shared one now: the account may have joined it, and is then spared the picker.
   */
  const settle = async (
    token: TokenResponse,
  ): Promise<{ token: TokenResponse; cookie?: string }> => {
    if (shared === undefined) return { token }
    const organization = decodeTokenClaims(token.access_token)?.org_id
    if (named || organization === shared || token.refresh_token === undefined)
      return { token, cookie: returnedCookie(organization === shared) }
    try {
      const scoped = await authenticate({
        grant_type: 'refresh_token',
        refresh_token: token.refresh_token,
        organization_id: shared,
      })
      return { token: { ...token, ...definedOf(scoped) }, cookie: returnedCookie(true) }
    } catch {
      // WorkOS leaves the session as it is when it refuses an organization.
      return { token, cookie: returnedCookie(false) }
    }
  }
  const signIn = async (): Promise<TokenResponse> => {
    let mayAskAgain = !attempt.again && options.accepts !== undefined
    for (;;) {
      const answer = await callback.answer(attempt.state)
      try {
        const token = await authenticate({
          grant_type: 'authorization_code',
          code: answer.code,
          code_verifier: attempt.verifier,
          redirect_uri: callback.redirectUri,
        })
        const accepted = options.accepts?.(token) ?? true
        if (!accepted && mayAskAgain) {
          mayAskAgain = false
          attempt = attemptOf(true)
          callback.expect(attempt.state)
          // That sign-in came back: no cookie of an unfinished one counts.
          await answer.redirect(leave(undefined))
          continue
        }
        const settled = await settle(token)
        await answer.show(
          accepted ? signedInPage(token) : otherAccountPage(token, options),
          settled.cookie,
        )
        return settled.token
      } catch (cause) {
        await answer.show(failedPage())
        throw cause
      }
    }
  }
  try {
    callback.expect(attempt.state)

    log.info(
      `Opening your browser${options.loginHint ? ` to sign in as ${options.loginHint}` : ''}`,
    )
    // Opened again, it starts over without the shared organization (`browser-organization.ts`).
    log.dim(`  If it does not open, or the sign-in page does not let you in: ${callback.startUrl}`)
    log.dim('  If the browser cannot reach this machine, press Ctrl-C and add --device.')
    ;(options.open ?? openUrl)(callback.startUrl)

    return await withSpinner(
      'Waiting for you to sign in in your browser',
      true,
      () => within(signIn(), waitMs),
      {
        safetyMs: waitMs,
        longRunningText: 'Still waiting for the sign-in in your browser.',
        interruptedText: 'Sign-in cancelled. Nothing was changed.',
      },
    )
  } finally {
    callback.close()
  }
}

type Attempt = {
  readonly state: string
  readonly verifier: string
  /** Show the sign-in page whoever the browser is signed in as. */
  readonly again: boolean
}

type Leave = { readonly location: string; readonly cookie?: string }

/** The members a refresh answered with; the others keep what the sign-in said. */
function definedOf(token: TokenResponse): TokenResponse {
  return Object.fromEntries(Object.entries(token).filter(([, value]) => value !== undefined))
}

/** The browser came back with a code, and waits for what to show. */
type Answer = {
  readonly code: string
  readonly redirect: (to: Leave) => Promise<void>
  readonly show: (page: string, cookie?: string) => Promise<void>
}

/** Wait on 127.0.0.1 for the answer that carries the expected `state`; any other request changes nothing. */
async function listen(leave: (cookies: string | undefined) => Leave): Promise<{
  /** The address the browser opens: it leaves for the IdP from there. */
  readonly startUrl: string
  readonly redirectUri: string
  /** Take the answer that carries `state`, once, from now on. */
  readonly expect: (state: string) => void
  readonly answer: (state: string) => Promise<Answer>
  readonly close: () => void
}> {
  const waiting = new Map<string, PromiseWithResolvers<Answer>>()
  let expected: string | undefined
  const startPath = `/sign-in/${randomBytes(8).toString('hex')}`
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const send = (status: number, headers: Record<string, string>, body = '') =>
      new Promise<void>((resolve) => {
        response.once('close', resolve)
        response.writeHead(status, {
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          Connection: 'close',
          ...headers,
        })
        response.end(body)
      })
    const setCookie = (cookie: string | undefined): Record<string, string> =>
      cookie === undefined ? {} : { 'Set-Cookie': cookie }
    const show = (status: number, page: string, cookie?: string) =>
      send(
        status,
        { 'Content-Type': 'text/html; charset=utf-8', ...PAGE_HEADERS, ...setCookie(cookie) },
        page,
      )
    const redirect = ({ location, cookie }: Leave) =>
      send(302, { Location: location, ...setCookie(cookie) })
    if (request.method === 'GET' && url.pathname === startPath && expected !== undefined)
      return void redirect(leave(request.headers.cookie))
    if (request.method !== 'GET' || url.pathname !== CALLBACK_PATH)
      return void show(404, resultPage('Not found', ''))
    const state = url.searchParams.get('state')
    if (state === null || state !== expected) {
      return void show(
        400,
        resultPage('This page is out of date', 'Your terminal is waiting for another sign-in.'),
      )
    }
    expected = undefined
    const code = url.searchParams.get('code')
    if (code) {
      return waiting.get(state)?.resolve({
        code,
        redirect,
        show: (page, cookie) => show(200, page, cookie),
      })
    }
    void show(200, failedPage())
    waiting
      .get(state)
      ?.reject(
        new AstraleError(
          'IDP_LOGIN_FAILED',
          url.searchParams.get('error_description') ??
            url.searchParams.get('error') ??
            'The sign-in returned no authorization code.',
        ),
      )
  })
  await listening(server)
  const { port } = server.address() as AddressInfo
  return {
    startUrl: `http://127.0.0.1:${port}${startPath}`,
    redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`,
    expect: (state) => {
      const answer = Promise.withResolvers<Answer>()
      // It may be refused before anyone waits on it.
      answer.promise.catch(() => undefined)
      waiting.set(state, answer)
      expected = state
    },
    answer: (state) => waiting.get(state)!.promise,
    close: () => server.close(),
  }
}

function listening(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', (cause) =>
      reject(
        new AstraleError(
          'IDP_CALLBACK_UNAVAILABLE',
          'Could not open a local port for the sign-in to return to.',
          'Run the command again with --device.',
          { cause },
        ),
      ),
    )
    server.listen(0, '127.0.0.1', resolve)
  })
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new AstraleError(
            'IDP_LOGIN_FAILED',
            'The browser never returned from the sign-in.',
            'Run the command again, with --device if the browser cannot reach this machine.',
          ),
        ),
      ms,
    )
  })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}
