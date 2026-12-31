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

/** Opens the CLI's address, with the cookie the browser kept: where it leaves for, and its cookie. */
async function leaveFrom(url: string, cookie = '') {
  const left = await fetch(url, { redirect: 'manual', headers: { cookie } })
  return { to: new URL(left.headers.get('location')!), cookie: keptBy(left) }
}

/** The cookie as the browser sends it back. */
function keptBy(response: Response): string {
  return response.headers.get('set-cookie')?.split(';')[0] ?? ''
}

/** The browser: hands the authorize address to `act` once, and keeps what it returned. */
function browser(act: (authorize: URL, callback: URL) => Promise<void>) {
  const opened: URL[] = []
  return {
    opened,
    open: (url: string) => {
      void leaveFrom(url).then(({ to }) => {
        opened.push(to)
        return act(to, new URL(to.searchParams.get('redirect_uri')!))
      })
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
    expect(await shown).toContain('As lea@acme.com')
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
    expect(await shown).toContain('As lea@acme.com')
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

  describe('which organization a sign-in names', () => {
    const KEPT = 'astrale-cli-sign-in='
    const jwt = (organization: string) =>
      `e30.${Buffer.from(JSON.stringify({ sub: 'u', org_id: organization })).toString('base64url')}.sig`

    /** One sign-in of a browser that holds `cookie`, by an account whose organizations are given. */
    async function signInHolding(cookie: string, own: string, shared: boolean) {
      const requests: Json[] = []
      const kept = Promise.withResolvers<string>()
      let named = null as string | null
      const answer = () => {
        const asked = requests.at(-1)!
        if (asked.grant_type === 'refresh_token')
          return shared
            ? Response.json({ access_token: jwt('org_shared'), refresh_token: 'rt-shared' })
            : Response.json({ error: 'invalid_grant' }, { status: 400 })
        const organization = named !== null && shared ? 'org_shared' : own
        return Response.json({ access_token: jwt(organization), refresh_token: 'rt' })
      }
      const token = await signInThroughBrowser(idp(requests, answer), {
        clientId: 'c_1',
        organizationId: 'org_shared',
        open: (url) =>
          void leaveFrom(url, cookie).then(async ({ to }) => {
            named = to.searchParams.get('organization_id')
            const callback = new URL(to.searchParams.get('redirect_uri')!)
            kept.resolve(keptBy(await fetch(withAnswer(callback, 'c', to))))
          }),
      })
      return { named, kept: await kept.promise, token, asked: requests.length }
    }

    test('names the shared one, and again for an account that is in it', async () => {
      const first = await signInHolding('', 'org_own', true)
      expect(first).toMatchObject({ named: 'org_shared', kept: KEPT, asked: 1 })
    })

    test('names none for an account outside it, until the account joins it', async () => {
      const first = await signInHolding('', 'org_own', false)
      expect(first).toMatchObject({ named: 'org_shared', kept: `${KEPT}outside`, asked: 1 })
      const second = await signInHolding(first.kept, 'org_own', false)
      expect(second).toMatchObject({ named: null, kept: `${KEPT}outside` })
      expect(second.token.refresh_token).toBe('rt')
      const joined = await signInHolding(`a=1; ${first.kept}`, 'org_own', true)
      expect(joined).toMatchObject({ named: null, kept: KEPT })
      expect(joined.token.refresh_token).toBe('rt-shared')
    })

    test('names none once two sign-ins never came back, in the same command too', async () => {
      const stuck = `${KEPT}left.2.${Date.now() - 60_000}`
      expect((await signInHolding(stuck, 'org_own', true)).named).toBeNull()
      for (const kept of [`left.1.${Date.now() - 60_000}`, `left.2.${Date.now()}`])
        expect((await signInHolding(KEPT + kept, 'org_own', true)).named).toBe('org_shared')
      const asked: (string | null)[] = []
      await signInThroughBrowser(idp([], tokens), {
        clientId: 'c_1',
        organizationId: 'org_shared',
        open: (url) =>
          void leaveFrom(url).then(async (first) => {
            expect(first.cookie).toMatch(/=left\.1\.\d+$/u)
            const closedTab = await leaveFrom(url, `${KEPT}left.1.${Date.now() - 60_000}`)
            expect(closedTab.cookie).toMatch(/=left\.2\.\d+$/u)
            const again = await leaveFrom(url, stuck)
            for (const { to } of [first, again]) asked.push(to.searchParams.get('organization_id'))
            const callback = new URL(again.to.searchParams.get('redirect_uri')!)
            await fetch(withAnswer(callback, 'c', again.to))
          }),
      })
      expect(asked).toEqual(['org_shared', null])
    })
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
