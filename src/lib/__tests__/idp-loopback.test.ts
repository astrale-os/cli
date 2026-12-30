import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import type { IdpConfig } from '../idp/provider'

import { browserIsLocal, signInThroughBrowser } from '../idp/loopback'

type Json = Record<string, string>

let server: ReturnType<typeof Bun.serve> | undefined

afterEach(async () => {
  await server?.stop(true)
  server = undefined
})

/** A WorkOS-style IdP whose token endpoint takes JSON and answers with `answer`. */
function idp(requests: Json[], answer: () => Response): IdpConfig {
  server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      requests.push((await request.json()) as Json)
      return answer()
    },
  })
  const issuer = `http://127.0.0.1:${server.port}`
  return {
    name: 'workos',
    entry: { issuer, builtIn: true, createdAt: '', updatedAt: '' },
    metadata: {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      jwks_uri: `${issuer}/jwks`,
    },
    client: { token_request_format: 'json' },
  }
}

const tokens = () => Response.json({ access_token: 'at', refresh_token: 'rt' })

/** The browser: hands the authorize address to `act` once, and keeps what it returned. */
function browser(act: (authorize: URL, callback: URL) => Promise<void>) {
  const opened: URL[] = []
  return {
    opened,
    open: (url: string) => {
      const authorize = new URL(url)
      opened.push(authorize)
      void act(authorize, new URL(authorize.searchParams.get('redirect_uri')!))
    },
  }
}

function answerWith(callback: URL, parameters: Json): Promise<Response> {
  for (const [name, value] of Object.entries(parameters)) callback.searchParams.set(name, value)
  return fetch(callback)
}

describe('sign-in through the browser of this machine', () => {
  test('names the expected account, asks for it again, and proves the code is its own', async () => {
    const requests: Json[] = []
    const { open, opened } = browser(async (authorize, callback) => {
      await answerWith(callback, { code: 'code-1', state: authorize.searchParams.get('state')! })
    })
    const token = await signInThroughBrowser(idp(requests, tokens), {
      clientId: 'c_1',
      loginHint: 'lea@acme.com',
      signInAgain: true,
      organizationId: 'org_1',
      open,
    })

    expect(token.access_token).toBe('at')
    const asked = Object.fromEntries(opened[0]!.searchParams)
    expect(asked).toMatchObject({
      client_id: 'c_1',
      response_type: 'code',
      provider: 'authkit',
      login_hint: 'lea@acme.com',
      prompt: 'login',
      organization_id: 'org_1',
      code_challenge_method: 'S256',
    })
    expect(asked.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      client_id: 'c_1',
    })
    expect(createHash('sha256').update(requests[0]!.code_verifier!).digest('base64url')).toBe(
      asked.code_challenge!,
    )
    // The port served this sign-in only.
    expect(await fetch(asked.redirect_uri!).catch(() => 'closed')).toBe('closed')
  })

  test('leaves the browser its account when nobody is expected', async () => {
    const { open, opened } = browser(async (authorize, callback) => {
      await answerWith(callback, { code: 'code-1', state: authorize.searchParams.get('state')! })
    })
    await signInThroughBrowser(idp([], tokens), { clientId: 'c_1', open })
    expect(opened[0]!.searchParams.has('prompt')).toBe(false)
    expect(opened[0]!.searchParams.has('login_hint')).toBe(false)
    expect(opened[0]!.searchParams.has('organization_id')).toBe(false)
  })

  test('ignores an answer that is not for this sign-in', async () => {
    const requests: Json[] = []
    const statuses: number[] = []
    const { open } = browser(async (authorize, callback) => {
      statuses.push((await answerWith(new URL(callback), { code: 'other', state: 'x' })).status)
      statuses.push((await fetch(new URL('/elsewhere', callback))).status)
      await answerWith(callback, { code: 'code-1', state: authorize.searchParams.get('state')! })
    })
    await signInThroughBrowser(idp(requests, tokens), { clientId: 'c_1', open })
    expect(statuses).toEqual([400, 404])
    expect(requests.map(({ code }) => code)).toEqual(['code-1'])
  })

  test('says why the IdP refused, and stops waiting', async () => {
    const requests: Json[] = []
    const { open } = browser(async (authorize, callback) => {
      await answerWith(callback, {
        error: 'access_denied',
        error_description: 'Refused by the organization.',
        state: authorize.searchParams.get('state')!,
      })
    })
    await expect(
      signInThroughBrowser(idp(requests, tokens), { clientId: 'c_1', open }),
    ).rejects.toThrow('Refused by the organization.')
    await expect(
      signInThroughBrowser(idp(requests, tokens), { clientId: 'c_1', open: () => {}, waitMs: 20 }),
    ).rejects.toThrow('The browser never returned')
    expect(requests).toEqual([])
  })
})

test.each([
  [{}, 'darwin', true],
  [{ SSH_CONNECTION: '1' }, 'darwin', false],
  [{ CODESPACES: 'true' }, 'linux', false],
  [{ DISPLAY: ':0' }, 'linux', true],
  [{ DISPLAY: ':0', WSL_DISTRO_NAME: 'Ubuntu' }, 'linux', false],
  [{}, 'linux', false],
  [{ CI: '1' }, 'darwin', false],
] as const)('browserIsLocal(%p, %p) is %p', (env, platform, local) => {
  expect(browserIsLocal({ env, argv: [], tty: true }, platform)).toBe(local)
  expect(browserIsLocal({ env, argv: [], tty: false }, platform)).toBe(false)
})
