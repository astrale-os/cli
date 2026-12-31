import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import type { IdpConfig, TokenResponse } from '../idp/provider'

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
  test('names the expected account and organization, and proves the code is its own', async () => {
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

  /** Follows the page where the CLI sends it, and signs in there as `next`. */
  function browserSignedInAs(first: string, next: string) {
    const page = Promise.withResolvers<string>()
    const { open, opened } = browser(async (authorize, callback) => {
      const back = await fetch(withAnswer(callback, first, authorize), { redirect: 'manual' })
      if (back.status !== 302) return page.resolve(await back.text())
      const again = new URL(back.headers.get('location')!)
      opened.push(again)
      page.resolve(await (await fetch(withAnswer(callback, next, again))).text())
    })
    return { open, opened, shown: page.promise }
  }

  function withAnswer(callback: URL, code: string, authorize: URL): URL {
    const url = new URL(callback)
    url.searchParams.set('code', code)
    url.searchParams.set('state', authorize.searchParams.get('state')!)
    return url
  }

  /** The IdP signs in whoever the code names. */
  const byCode = (requests: Json[]) => () => {
    const email = requests.at(-1)!.code!
    return Response.json({ access_token: email, user: { id: `user_${email}`, email } })
  }
  const isLea = (token: TokenResponse) => token.user?.['email'] === 'lea@acme.com'

  test('a browser signed in as the expected account returns without the sign-in page', async () => {
    const requests: Json[] = []
    const { open, opened, shown } = browserSignedInAs('lea@acme.com', 'nobody')
    const token = await signInThroughBrowser(idp(requests, byCode(requests)), {
      clientId: 'c_1',
      loginHint: 'lea@acme.com',
      accepts: isLea,
      open,
    })
    expect(token.access_token).toBe('lea@acme.com')
    expect(opened).toHaveLength(1)
    expect(opened[0]!.searchParams.has('prompt')).toBe(false)
    expect(await shown).toContain('Signed in as lea@acme.com')
  })

  test('a browser signed in as another account goes on to the sign-in page, in the same tab', async () => {
    const requests: Json[] = []
    const { open, opened, shown } = browserSignedInAs('marc@acme.com', 'lea@acme.com')
    const token = await signInThroughBrowser(idp(requests, byCode(requests)), {
      clientId: 'c_1',
      loginHint: 'lea@acme.com',
      accepts: isLea,
      open,
    })
    expect(token.access_token).toBe('lea@acme.com')
    const [first, second] = opened.map((url) => url.searchParams)
    expect(second!.get('prompt')).toBe('login')
    expect(second!.get('login_hint')).toBe('lea@acme.com')
    expect(second!.get('state')).not.toBe(first!.get('state'))
    expect(second!.get('code_challenge')).not.toBe(first!.get('code_challenge'))
    expect(await shown).toContain('Signed in as lea@acme.com')
  })

  test('asks once: another account chosen there is told so, and left to the caller', async () => {
    const requests: Json[] = []
    const { open, opened, shown } = browserSignedInAs('marc@acme.com', '<b>max@acme.com')
    const token = await signInThroughBrowser(idp(requests, byCode(requests)), {
      clientId: 'c_1',
      loginHint: 'lea@acme.com',
      accepts: isLea,
      open,
    })
    expect(token.access_token).toBe('<b>max@acme.com')
    expect(opened).toHaveLength(2)
    const page = await shown
    expect(page).toContain('&#60;b&#62;max@acme.com signed in, but lea@acme.com was expected')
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
