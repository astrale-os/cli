import type { AddressInfo } from 'node:net'

import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'

import { AstraleError } from '../../errors'
import { openUrl } from '../proc'
import { canPrompt, type PromptGate } from '../terminal/interactive'
import { log, withSpinner } from '../terminal/log'
import { failedPage, otherAccountPage, PAGE_HEADERS, resultPage, signedInPage } from './pages'
import {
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
  /** The organization the session starts in; none lets the IdP ask an account of several. */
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
  const callback = await listen()
  const ask = (again: boolean): Attempt => {
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const url = new URL(endpoint)
    const parameters: Record<string, string | undefined> = {
      client_id: options.clientId,
      response_type: 'code',
      provider: 'authkit',
      redirect_uri: callback.redirectUri,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      login_hint: options.loginHint,
      prompt: again ? 'login' : undefined,
      organization_id: options.organizationId,
    }
    for (const [name, value] of Object.entries(parameters))
      if (value !== undefined) url.searchParams.set(name, value)
    return { url: url.href, state, verifier }
  }
  const exchange = async (code: string, verifier: string): Promise<TokenResponse> =>
    normalizeTokenResponse(
      await tokenResponseFrom(
        await fetch(
          idp.metadata.token_endpoint,
          post(
            new URLSearchParams({
              grant_type: 'authorization_code',
              client_id: options.clientId,
              code,
              code_verifier: verifier,
              redirect_uri: callback.redirectUri,
            }),
            idp,
          ),
        ),
      ),
    )
  const signIn = async (first: Attempt): Promise<TokenResponse> => {
    let attempt = first
    let mayAskAgain = options.signInAgain !== true && options.accepts !== undefined
    for (;;) {
      const answer = await callback.answer(attempt.state)
      try {
        const token = await exchange(answer.code, attempt.verifier)
        const accepted = options.accepts?.(token) ?? true
        if (!accepted && mayAskAgain) {
          mayAskAgain = false
          attempt = ask(true)
          callback.expect(attempt.state)
          await answer.redirect(attempt.url)
          continue
        }
        await answer.show(accepted ? signedInPage(token) : otherAccountPage(token, options))
        return token
      } catch (cause) {
        await answer.show(failedPage())
        throw cause
      }
    }
  }
  try {
    const first = ask(options.signInAgain === true)
    callback.expect(first.state)

    log.info(
      `Opening your browser${options.loginHint ? ` to sign in as ${options.loginHint}` : ''}`,
    )
    log.dim(`  If it does not open: ${first.url}`)
    log.dim('  If that page cannot return here, press Ctrl-C and add --device.')
    ;(options.open ?? openUrl)(first.url)

    return await withSpinner(
      'Waiting for you to sign in in your browser',
      true,
      () => within(signIn(first), waitMs),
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

type Attempt = { readonly url: string; readonly state: string; readonly verifier: string }

/** The browser came back with a code, and waits for what to show. */
type Answer = {
  readonly code: string
  readonly redirect: (url: string) => Promise<void>
  readonly show: (page: string) => Promise<void>
}

/** Wait on 127.0.0.1 for the answer that carries the expected `state`; any other request changes nothing. */
async function listen(): Promise<{
  readonly redirectUri: string
  /** Take the answer that carries `state`, once, from now on. */
  readonly expect: (state: string) => void
  readonly answer: (state: string) => Promise<Answer>
  readonly close: () => void
}> {
  const waiting = new Map<string, PromiseWithResolvers<Answer>>()
  let expected: string | undefined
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
    const show = (status: number, page: string) =>
      send(status, { 'Content-Type': 'text/html; charset=utf-8', ...PAGE_HEADERS }, page)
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
        redirect: (to) => send(302, { Location: to }),
        show: (page) => show(200, page),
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
