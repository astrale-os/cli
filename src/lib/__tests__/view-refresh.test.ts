import { describe, expect, mock, test } from 'bun:test'
import { once } from 'node:events'
import { request as httpRequest } from 'node:http'

import type { withClientSession } from '../../connection'
import type { ViewServeConfig } from '../view/session'

import { refreshViewPlacement } from '../view/refresh'
import { HOST, mintedCredential, serving, sessionView, viewConfig } from './view.fixture'

type Route = ViewServeConfig['session']['view']['route']

/** A refreshable View session; with `identities`, it may switch between alice and bob. */
function fixture(identities?: boolean, external = true): ViewServeConfig {
  return viewConfig('refresh', {
    handshake: identities === undefined ? 'none' : 'shell',
    issuer: external ? 'https://example.test' : 'https://kernel.test',
    ...(identities === undefined ? {} : { identity: 'alice' }),
    kernel: { instance: 'retained', as: identities === undefined ? 'owner' : 'alice' },
    ...(identities ? { identities: ['alice', 'bob'] } : {}),
  })
}

/** A Kernel connection on the session's own Kernel whose View Nodes are the `views` `domainViews` answers. */
function kernelWith(config: ViewServeConfig, domainViews: () => Promise<{ views: Route[] }>) {
  const connect: typeof withClientSession = async (options, action) => {
    expect(options).toEqual(config.kernel)
    return action({
      session: { view: sessionView(domainViews) },
      target: { url: config.proxy.kernelUrl, kernelIssuer: config.proxy.issuer },
    } as never)
  }
  return connect
}

describe('in-place View refresh', () => {
  test('refuses a retargeted bookmark or a View no longer published, never swapping in another', async () => {
    const config = fixture()
    const domainViews = mock(async () => ({ views: [config.session.view.route] }))
    const retargeted: typeof withClientSession = async (_options, action) =>
      action({
        session: { view: sessionView(domainViews) },
        target: { url: 'https://another.test', kernelIssuer: 'https://another.test' },
      } as never)
    await expect(refreshViewPlacement(config, retargeted)).rejects.toThrow('another Kernel')
    expect(domainViews).not.toHaveBeenCalled()

    const other = { ...config.session.view.route, key: 'example.test:view.other' as Route['key'] }
    const connect = kernelWith(config, async () => ({ views: [other] }))
    await expect(refreshViewPlacement(config, connect)).rejects.toThrow('no longer published')
  })

  test('re-resolves the same View in its Domain, retains its URL, and notifies the existing page', async () => {
    const config = fixture()
    const updated = { ...config.session.view.route, href: 'https://example.test/new' }
    const domainViews = mock(async () => ({ views: [updated] }))
    const persist = mock(async () => {})
    await serving(config, { connect: kernelWith(config, domainViews), persist }, async (base) => {
      const before = await (await fetch(`${base}/config.json`, { headers: HOST })).json()
      expect(before.revision).toBe(0)
      expect((await fetch(`${base}/refresh`, { method: 'POST' })).status).toBe(200)
      const after = await (await fetch(`${base}/config.json`, { headers: HOST })).json()
      expect(after).toMatchObject({
        sessionId: before.sessionId,
        revision: 1,
        view: { target: '/:example.test', route: { href: 'https://example.test/new' } },
      })
      expect(domainViews).toHaveBeenCalledTimes(1)
      expect(persist).toHaveBeenCalledWith(
        expect.objectContaining({
          id: config.session.id,
          pageUrl: config.session.pageUrl,
          view: { target: '/:example.test', route: updated },
        }),
      )
      const heartbeat = await fetch(`${base}/status`, {
        method: 'POST',
        body: JSON.stringify({ state: 'alive' }),
      })
      expect(await heartbeat.json()).toEqual({ revision: 1 })
      expect((await fetch(`${base}/refresh`)).status).toBe(404)
    })
  })

  test('retains the last good placement and revision when re-resolution fails', async () => {
    const config = fixture()
    const persist = mock(async () => {})
    const connect: typeof withClientSession = async () => {
      throw new Error('Kernel unavailable')
    }
    await serving(config, { connect, persist }, async (base) => {
      expect((await fetch(`${base}/refresh`, { method: 'POST' })).status).toBe(502)
      const current = await (await fetch(`${base}/config.json`, { headers: HOST })).json()
      expect(current).toMatchObject({ revision: 0, view: config.session.view })
      expect(persist).not.toHaveBeenCalled()
    })
  })
})

describe('the release the Kernel serves now', () => {
  const current = (base: string) => fetch(`${base}/current`, { headers: HOST })

  test('reads the release of the session View as its caller, and holds the one its window moves to', async () => {
    const config = fixture()
    const first = config.session.view
    const persist = mock(async (_record: unknown) => {})
    let routes = [first.route]
    const domainViews = mock(async () => ({ views: routes }))
    await serving(config, { connect: kernelWith(config, domainViews), persist }, async (base) => {
      expect(await (await current(base)).json()).toEqual({ view: first })
      expect(persist).not.toHaveBeenCalled()

      // Released again: the window moves to the next release in place, so the page keeps its
      // revision, and the session lists the release it runs.
      const next = {
        target: first.target,
        route: { ...first.route, issuer: 'https://next.example.test' },
      }
      routes = [next.route as Route]
      expect(await (await current(base)).json()).toEqual({ view: next })
      expect(persist.mock.calls).toEqual([
        [expect.objectContaining({ id: config.session.id, pid: process.pid, view: next })],
      ])
      expect(await (await current(base)).json()).toEqual({ view: next })
      expect(persist).toHaveBeenCalledTimes(1)

      // A Domain that no longer publishes the View answers that it serves none.
      routes = []
      expect(await (await current(base)).json()).toEqual({ view: null })
      const served = await (await fetch(`${base}/config.json`, { headers: HOST })).json()
      expect(served).toMatchObject({ revision: 0, view: next })
    })
    expect(domainViews).toHaveBeenCalledTimes(4)
    expect(persist).toHaveBeenCalledTimes(1)
  })

  test('gives way to the release a refresh commits while it reads', async () => {
    const config = fixture()
    const first = config.session.view
    const persist = mock(async (_record: unknown) => {})
    const refreshed = { ...first.route, href: 'https://example.test/refreshed' } as Route
    const stale = { ...first.route, issuer: 'https://stale.example.test' } as Route
    let answer!: () => void
    const answered = new Promise<void>((resolve) => (answer = resolve))
    let calls = 0
    const domainViews = mock(async () => {
      // The first read is the window's, and the Kernel answers it only after the refresh commits.
      if (++calls === 1) {
        await answered
        return { views: [stale] }
      }
      return { views: [refreshed] }
    })
    await serving(config, { connect: kernelWith(config, domainViews), persist }, async (base) => {
      const reading = current(base)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect((await fetch(`${base}/refresh`, { method: 'POST' })).status).toBe(200)
      answer()
      expect(await (await reading).json()).toEqual({ view: { target: first.target, route: stale } })

      const served = await (await fetch(`${base}/config.json`, { headers: HOST })).json()
      expect(served).toMatchObject({
        revision: 1,
        view: { target: first.target, route: refreshed },
      })
    })
    expect(persist.mock.calls).toEqual([
      [expect.objectContaining({ view: { target: first.target, route: refreshed } })],
    ])
  })

  test('gives no answer when the Kernel gives none', async () => {
    const config = fixture()
    const connect: typeof withClientSession = async () => {
      throw new Error('Kernel unavailable')
    }
    await serving(config, { connect }, async (base) => {
      expect((await current(base)).status).toBe(502)
    })
  })
})

type IdentityHooks = {
  identities?: false
  mint?: (identity: string) => Promise<string>
  exchange?: (identity: string, issuer: string) => Promise<string>
  resolve?: (identity: string) => Promise<void | ViewServeConfig['session']['view']['route']>
  persist?: () => Promise<void>
}

/** Serve an identity-switching View whose Kernel answers through `hooks`, and run `body`. */
async function withIdentityView(
  hooks: IdentityHooks,
  body: (view: {
    request: (path: string, revision?: number, json?: object, headers?: object) => Promise<Response>
    /** The page of `revision` asking for the credential of the View release it loaded. */
    token: (revision?: number) => Promise<Response>
    callers: string[]
    records: string[]
    origin: string
  }) => Promise<void>,
) {
  const config = fixture(hooks.identities !== false, hooks.exchange !== undefined)
  const callers: string[] = []
  const records: string[] = []
  const connect: typeof withClientSession = async (options, action) => {
    const identity = options.as!
    callers.push(identity)
    return action({
      target: {
        url: config.proxy.kernelUrl,
        kernelIssuer: config.proxy.issuer,
        ...(hooks.exchange ? { domainIssuer: 'https://managed.test' } : {}),
      },
      session: {
        view: sessionView(async () => ({
          views: [(await hooks.resolve?.(identity)) ?? config.session.view.route],
        })),
      },
      auth: {
        mint: () =>
          hooks.mint?.(identity) ?? Promise.resolve(mintedCredential(`credential-${identity}`)),
      },
    } as never)
  }
  const exchange = async (options: { as?: string }, target: { domainIssuer?: string }) => ({
    token: await hooks.exchange!(options.as!, target.domainIssuer!),
    expiresAt: Date.now() + 240_000,
  })
  const persist = async (record: { identity?: string }) => {
    await hooks.persist?.()
    records.push(record.identity!)
  }
  await serving(config, { connect, exchange, persist } as never, (session) => {
    const origin = new URL(session).origin
    const request = (path: string, revision = 0, json?: object, headers = {}) =>
      fetch(`${session}/${path}`, {
        method: path === 'config.json' ? 'GET' : 'POST',
        headers: {
          origin,
          ...HOST,
          'x-astrale-view-revision': String(revision),
          'content-type': 'application/json',
          ...headers,
        },
        ...(json ? { body: JSON.stringify(json) } : {}),
      })
    const token = async (revision = 0) => {
      const { view } = await (await request('config.json', revision)).json()
      return request('token', revision, { view })
    }
    return body({ request, token, callers, records, origin })
  })
}

/**
 * A host page's POST to `path` on revision 0, admitted by the server before its body is sent: the
 * body arrives only with `finish`.
 */
async function slowRequest(origin: string, path: string) {
  const slow = httpRequest(`${origin}/s/refresh/${path}`, {
    method: 'POST',
    headers: {
      origin,
      expect: '100-continue',
      'x-astrale-view-host': '1',
      'x-astrale-view-revision': '0',
    },
  })
  const response = new Promise<{ status: number; text: string }>((resolve, reject) => {
    slow.on('response', (result) => {
      const chunks: Buffer[] = []
      result.on('data', (chunk: Buffer) => chunks.push(chunk))
      result.on('end', () =>
        resolve({ status: result.statusCode!, text: Buffer.concat(chunks).toString('utf8') }),
      )
    })
    slow.on('error', reject)
  })
  const admitted = once(slow, 'continue')
  slow.flushHeaders()
  await admitted
  return {
    finish: (json: object) => {
      slow.end(JSON.stringify(json))
      return response
    },
    destroy: () => slow.destroy(),
  }
}

describe('View identity switching', () => {
  test('uses the newly resolved View issuer on identity switch and refresh', () => {
    const route = fixture(true).session.view.route
    let next = route
    const exchanged: string[] = []
    return withIdentityView(
      {
        resolve: async () => next,
        exchange: async (identity, issuer) => {
          const token = `${identity}:${issuer}`
          exchanged.push(token)
          return token
        },
      },
      async ({ request, token }) => {
        expect(await (await token()).json()).toMatchObject({
          token: 'alice:https://example.test',
        })
        next = { ...route, issuer: 'https://new-app.test' as typeof route.issuer }
        expect((await request('identity', 0, { identity: 'bob' })).status).toBe(200)
        expect(await (await token(1)).json()).toMatchObject({
          token: 'bob:https://new-app.test',
        })
        next = { ...route, issuer: 'https://refreshed-app.test' as typeof route.issuer }
        expect((await request('refresh', 1)).status).toBe(200)
        expect(await (await token(2)).json()).toMatchObject({
          token: 'bob:https://refreshed-app.test',
        })
        expect(exchanged).toEqual([
          'alice:https://example.test',
          'bob:https://new-app.test',
          'bob:https://refreshed-app.test',
        ])
      },
    )
  })

  test('re-resolves and mints as the selected identity while invalidating the old page', () =>
    withIdentityView({}, async ({ request, token, callers, records }) => {
      expect(await (await token()).json()).toMatchObject({
        token: mintedCredential('credential-alice'),
      })
      expect((await request('identity', 0, { identity: 'bob' })).status).toBe(200)
      expect(await (await request('config.json')).json()).toMatchObject({
        identity: 'bob',
        revision: 1,
        identities: ['alice', 'bob'],
      })
      expect(records).toEqual(['bob'])
      expect(callers).toEqual(['alice', 'bob', 'bob'])
      expect((await token(0)).status).toBe(409)
      expect((await request('kernel-token', 0)).status).toBe(409)
      expect(await (await token(1)).json()).toMatchObject({
        token: mintedCredential('credential-bob'),
      })
    }))

  test('requires opt-in, an allowed identity, and same-origin host requests', async () => {
    await withIdentityView({}, async ({ request, callers }) => {
      expect((await request('identity', 0, { identity: 'root' })).status).toBe(403)
      expect(
        (await request('identity', 0, { identity: 'bob' }, { origin: 'https://example.test' }))
          .status,
      ).toBe(403)
      expect((await request('token', 0, undefined, { 'x-astrale-view-host': '' })).status).toBe(403)
      expect(callers).toEqual([])
    })
    await withIdentityView({ identities: false }, async ({ request, callers }) => {
      expect((await request('identity', 0, { identity: 'bob' })).status).toBe(403)
      expect(callers).toEqual([])
    })
  })

  test.each(['resolve', 'persist'] as const)('retains the working identity if %s fails', (phase) =>
    withIdentityView(
      {
        [phase]: async (identity: string) => {
          if (identity === 'bob' || phase === 'persist') throw new Error('Denied')
          return mintedCredential('credential-alice')
        },
      },
      async ({ request, token, records }) => {
        expect((await request('identity', 0, { identity: 'bob' })).status).toBe(502)
        expect(await (await request('config.json')).json()).toMatchObject({
          identity: 'alice',
          revision: 0,
        })
        expect(await (await token()).json()).toMatchObject({
          token: mintedCredential('credential-alice'),
        })
        expect(records).toEqual([])
      },
    ),
  )

  test('rejects a stale switch whose body arrives after another switch commits', () =>
    withIdentityView({}, async ({ request, records, origin }) => {
      const slow = await slowRequest(origin, 'identity')
      try {
        expect((await request('identity', 0, { identity: 'bob' })).status).toBe(200)
        expect((await slow.finish({ identity: 'alice' })).status).toBe(409)
        expect(records).toEqual(['bob'])
      } finally {
        slow.destroy()
      }
    }))

  test("refuses a page the credential whose request arrives whole after another page's switch commits", () =>
    withIdentityView({}, async ({ request, callers, origin }) => {
      const { view } = await (await request('config.json', 0)).json()
      const slow = await slowRequest(origin, 'token')
      try {
        expect((await request('identity', 0, { identity: 'bob' })).status).toBe(200)
        const switched = [...callers]
        const answer = await slow.finish({ view })
        expect(answer.status).toBe(409)
        expect(answer.text).not.toContain('credential-bob')
        // Nothing is resolved or minted for the stale page.
        expect(callers).toEqual(switched)
      } finally {
        slow.destroy()
      }
    }))

  test('does not cache a delayed mint from the previous identity', () => {
    const started = Promise.withResolvers<void>()
    const delayed = Promise.withResolvers<string>()
    return withIdentityView(
      {
        mint: (identity: string) => {
          if (identity !== 'alice') return Promise.resolve(mintedCredential('credential-bob'))
          started.resolve()
          return delayed.promise
        },
      },
      async ({ request, token }) => {
        const old = token()
        await started.promise
        expect((await request('identity', 0, { identity: 'bob' })).status).toBe(200)
        delayed.resolve(mintedCredential('credential-alice'))
        expect((await old).status).toBe(502)
        expect(await (await token(1)).json()).toMatchObject({
          token: mintedCredential('credential-bob'),
        })
      },
    ).finally(() => delayed.resolve(mintedCredential('credential-alice')))
  })

  test('blocks other session updates while switching identity', () => {
    const started = Promise.withResolvers<void>()
    const delayed = Promise.withResolvers<void>()
    return withIdentityView(
      {
        resolve: async () => {
          started.resolve()
          await delayed.promise
        },
      },
      async ({ request, token }) => {
        const first = request('identity', 0, { identity: 'bob' })
        await started.promise
        expect((await request('identity', 0, { identity: 'alice' })).status).toBe(409)
        expect((await request('refresh')).status).toBe(409)
        expect((await token()).status).toBe(409)
        expect((await request('kernel-token')).status).toBe(409)
        delayed.resolve()
        expect((await first).status).toBe(200)
      },
    ).finally(() => delayed.resolve())
  })
})
