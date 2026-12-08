/**
 * Only the Studio's own page, and clients that are not browsers, drive the server: one guard
 * before every route — the API, the events stream, the page. A Studio launched with a token
 * answers only its parent and the pages it let in; one launched with no Project answers only
 * what opens one.
 */
import { afterEach, expect, test } from 'bun:test'

import {
  SESSION_ROUTES,
  STUDIO_BOOTSTRAP_HEADER,
  STUDIO_CONTRACT,
  STUDIO_SESSION_HEADER,
  STUDIO_SESSION_META,
  type LaunchState,
  type StudioBootstrap,
  type StudioShown,
  type StudioWork,
} from '../shared/contracts/launch'
import { studioAudience } from './api/guard'
import { broadcast } from './api/sse'
import { askClose, CLOSING, closingRefusal, takeBackClose } from './launch/closing'
import { pageReports } from './launch/pages'
import { sessionGate } from './launch/session'
import { studioFetch } from './serve'
import { disposeTestDomains, testDomain } from './test-domain'

afterEach(disposeTestDomains)

const PORT = 4319
const STUDIO = `127.0.0.1:${PORT}`
const REBOUND = `attacker.example:${PORT}`

const TOKEN = 'a-launch-token-of-at-least-32-characters'

let rendered = 0
afterEach(() => (rendered = 0))

/** the work under way, as the launch and the close disposition read it */
let work: StudioWork[] = []
afterEach(() => {
  work = []
  takeBackClose()
})

function server(
  dev?: string,
  options: {
    token?: string
    project?: string | null
    indexed?: boolean
    shown?: (shown: StudioShown | null) => void
  } = {},
) {
  const gate = sessionGate({ token: options.token })
  const launch = (): LaunchState => ({
    contract: STUDIO_CONTRACT,
    launch: options.token === undefined ? null : 'launch-1',
    pid: process.pid,
    project: options.project === undefined ? '/a/project' : options.project,
    indexed: options.indexed ?? true,
    index: null,
    auth: gate.guarded ? 'token' : 'none',
    work,
  })
  return studioFetch({
    audience: () =>
      studioAudience({
        port: PORT,
        boundHost: '127.0.0.1',
        devOrigin: dev,
        only: options.token !== undefined,
      }),
    session: () => gate,
    launch,
    close: { ask: (interrupt) => askClose(work, interrupt), takeBack: takeBackClose },
    rendered: () => rendered++,
    ...(options.shown === undefined ? {} : { pages: pageReports(options.shown) }),
    domains: () => [],
    notify: () => {},
    // the built page: its shell, with what the server puts in its head, under its policy
    serveStatic: (_path, _req, head) =>
      new Response(`<html><head>${head ?? ''}</head>the page</html>`, {
        headers: {
          'content-security-policy': POLICY,
          ...(head === undefined ? {} : { 'cache-control': 'no-store' }),
        },
      }),
  })
}

const PAGE = '<html><head></head>the page</html>'
const POLICY = "default-src 'self'"

/** A request as it reaches the server: its URL built from `Host`, as Bun builds it. */
function request(
  host: string,
  path: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
) {
  return new Request(`http://${host}${path}`, { ...init, headers: { host, ...init.headers } })
}

const write = (
  body: unknown,
  headers: Record<string, string> = {},
): RequestInit & {
  headers: Record<string, string>
} => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

const place = { action: 'set', lens: 'structure', positions: { 'class.Injected': { x: 1, y: 2 } } }

test('a page rebound to this address is refused everywhere, though it calls itself same-origin', async () => {
  const handle = testDomain()
  const layout = `/api/domain/${encodeURIComponent(handle.id)}/layout`
  const fetch = server()
  const rebound = { 'sec-fetch-site': 'same-origin', origin: `http://${REBOUND}` }

  // a write route
  const written = await fetch(request(REBOUND, layout, write(place, rebound)))
  expect(written.status).toBe(403)
  expect(await written.json()).toEqual({
    error: `This Studio answers only its own page: the host ${REBOUND} is not this Studio’s.`,
  })
  expect(await (await fetch(request(STUDIO, layout))).json()).toEqual({})

  // a read route, the events stream, the page itself
  for (const path of ['/api/project/domains', '/api/events', '/', '/api/ready']) {
    const read = await fetch(
      request(REBOUND, path, { headers: { 'sec-fetch-site': 'same-origin' } }),
    )
    expect(read.status).toBe(403)
  }
  // the refused stream registered no listener
  expect(broadcast({ type: 'project-domains' })).toBe(0)
})

test('a request from another site is refused on every method, reads included', async () => {
  const fetch = server()
  // an `<img>` on any page: a cross-site GET with no Origin
  for (const site of ['cross-site', 'same-site'])
    expect(
      (
        await fetch(
          request(STUDIO, '/api/project/domains', { headers: { 'sec-fetch-site': site } }),
        )
      ).status,
    ).toBe(403)
  // an Origin that is not exactly this Studio's: same host, other scheme or port, another name
  for (const origin of [
    'https://127.0.0.1:4319',
    'http://127.0.0.1:3000',
    'https://malicious.example',
    'null',
  ]) {
    const refused = await fetch(request(STUDIO, '/api/project/domains', { headers: { origin } }))
    expect(refused.status).toBe(403)
    expect((await refused.json()).error).toBe(
      `This Studio answers only its own page: the origin ${origin} is not this Studio’s.`,
    )
  }
})

test("the Studio's own page and clients that are not browsers are answered", async () => {
  const handle = testDomain()
  const layout = `/api/domain/${encodeURIComponent(handle.id)}/layout`
  const fetch = server()

  // the CLI, curl, the agent's bridge: neither Origin nor Sec-Fetch-Site
  expect((await fetch(request(STUDIO, '/api/project/domains'))).status).toBe(200)
  expect((await fetch(request(STUDIO, layout, write(place)))).status).toBe(200)
  expect((await fetch(request(STUDIO, '/api/ready'))).status).toBe(204)

  // the page, under any loopback name it was opened at
  for (const host of [STUDIO, `localhost:${PORT}`, `[::1]:${PORT}`]) {
    const own = { 'sec-fetch-site': 'same-origin', origin: `http://${host}` }
    expect((await fetch(request(host, layout, write(place, own)))).status).toBe(200)
    const page = await fetch(request(host, '/', { headers: { 'sec-fetch-site': 'none' } }))
    expect(await page.text()).toBe(PAGE)
  }
  expect((await (await fetch(request(STUDIO, layout))).json()).lenses).toEqual({
    structure: { 'class.Injected': { x: 1, y: 2 } },
  })
})

test('under --dev, the Vite dev origin is this Studio too, and nothing else is', async () => {
  const dev = 'http://127.0.0.1:5173'
  const fetch = server(dev)
  const fromVite = { 'sec-fetch-site': 'same-site', origin: dev }
  expect((await fetch(request(STUDIO, '/api/project/domains', { headers: fromVite }))).status).toBe(
    200,
  )
  expect(
    (await fetch(request('127.0.0.1:5173', '/api/project/domains', { headers: fromVite }))).status,
  ).toBe(200)
  // another loopback port is still another site
  const other = { 'sec-fetch-site': 'same-site', origin: 'http://127.0.0.1:3000' }
  expect((await fetch(request(STUDIO, '/api/project/domains', { headers: other }))).status).toBe(
    403,
  )
  // and without --dev, the Vite origin is no one
  expect(
    (await server()(request(STUDIO, '/api/project/domains', { headers: fromVite }))).status,
  ).toBe(403)
})

test('a loopback name at another port is a forwarded one, and answered as this Studio', async () => {
  const fetch = server()
  for (const host of ['localhost:3001', '127.0.0.1:8080', '[::1]:3001', 'localhost']) {
    const own = { 'sec-fetch-site': 'same-origin', origin: `http://${host}` }
    expect((await fetch(request(host, '/api/project/domains', { headers: own }))).status).toBe(200)
  }
  // another name at that port, or another page's origin, is not this Studio's
  expect((await fetch(request('localhost.attacker.example:3001', '/api/ready'))).status).toBe(403)
  const other = { origin: 'http://localhost:3000' }
  expect(
    (await fetch(request('localhost:3001', '/api/project/domains', { headers: other }))).status,
  ).toBe(403)
  // an embedded Studio answers only the origin it reported
  const embedded = server(undefined, { token: TOKEN })
  expect(
    (await embedded(request('127.0.0.1:3001', '/api/launch', { headers: bearer }))).status,
  ).toBe(403)
})

test('a server bound to another address answers that address, not any name', () => {
  const audience = studioAudience({ port: PORT, boundHost: '192.168.1.20' })
  expect(audience.hosts.has(`192.168.1.20:${PORT}`)).toBe(true)
  expect(audience.origins.has(`http://192.168.1.20:${PORT}`)).toBe(true)
  // a wildcard bind admits no name of its own: only the loopback names
  expect([...studioAudience({ port: PORT, boundHost: '0.0.0.0' }).hosts]).toEqual([
    `localhost:${PORT}`,
    `127.0.0.1:${PORT}`,
    `[::1]:${PORT}`,
  ])
})

/** The first frame of an events stream, then the stream is let go. */
async function firstFrame(response: Response): Promise<string> {
  const reader = response.body!.getReader()
  const { value } = await reader.read()
  await reader.cancel()
  return new TextDecoder().decode(value)
}

const bearer = { authorization: `Bearer ${TOKEN}` }

/** What the app does: a bootstrap on its bearer, then the document loaded with it. */
async function load(fetch: ReturnType<typeof server>, bootstrap?: string) {
  const handed =
    bootstrap ??
    (
      (await (
        await fetch(request(STUDIO, SESSION_ROUTES.bootstrap, { method: 'POST', headers: bearer }))
      ).json()) as StudioBootstrap
    ).bootstrap
  const page = await fetch(
    request(STUDIO, '/', {
      headers: { [STUDIO_BOOTSTRAP_HEADER]: handed, 'sec-fetch-site': 'none' },
    }),
  )
  const html = await page.clone().text()
  const session = new RegExp(`<meta name="${STUDIO_SESSION_META}" content="([^"]+)">`).exec(
    html,
  )?.[1]
  return { bootstrap: handed, page, html, session }
}

test('with a launch token, the API answers neither a bare page nor anyone without a credential', async () => {
  const fetch = server(undefined, { token: TOKEN })
  const own = { 'sec-fetch-site': 'same-origin', origin: `http://${STUDIO}` }
  // the agent's routes included: only its bridge is left to a grant of its own
  for (const path of [
    '/api/project/domains',
    '/api/events',
    '/api/launch',
    '/api/ready',
    '/api/agent/sessions',
  ]) {
    const refused = await fetch(request(STUDIO, path, { headers: own }))
    expect(refused.status).toBe(401)
    expect(refused.headers.get('cache-control')).toBe('no-store')
  }
  // the page's files are public and hold no secret: a document loaded without a bootstrap
  const bare = await fetch(request(STUDIO, '/', { headers: { 'sec-fetch-site': 'none' } }))
  expect(bare.status).toBe(200)
  expect(await bare.text()).toBe(PAGE)
  const wrong = await fetch(
    request(STUDIO, '/api/launch', { headers: { authorization: 'Bearer not-this-token' } }),
  )
  expect(await wrong.json()).toEqual({
    error: 'This credential is not this Studio’s.',
    session: true,
  })
  // the refused stream registered no listener
  expect(broadcast({ type: 'project-domains' })).toBe(0)
})

test('the app is answered on its bearer, the events stream included', async () => {
  const fetch = server(undefined, { token: TOKEN })
  const launch = await fetch(request(STUDIO, '/api/launch', { headers: bearer }))
  expect(launch.headers.get('cache-control')).toBe('no-store')
  expect(await launch.json()).toEqual({
    contract: STUDIO_CONTRACT,
    launch: 'launch-1',
    pid: process.pid,
    project: '/a/project',
    indexed: true,
    index: null,
    auth: 'token',
    work: [],
  })
  expect((await fetch(request(STUDIO, '/api/ready', { headers: bearer }))).status).toBe(204)
  const events = await fetch(request(STUDIO, '/api/events', { headers: bearer }))
  expect(events.headers.get('content-type')).toBe('text/event-stream')
  expect(await firstFrame(events)).toStartWith('data: {"type":"hello"')
})

test('a bootstrapped load is handed the session, uncached; its fetches and its events stream carry it', async () => {
  const fetch = server(undefined, { token: TOKEN })
  const { page, html, session } = await load(fetch)
  expect(page.status).toBe(200)
  expect(page.headers.get('cache-control')).toBe('no-store')
  expect(session).toBeString()
  // the session is a secret of the launch, never the token itself
  expect(html).not.toContain(TOKEN)
  expect(session).not.toBe(TOKEN)

  const own = {
    [STUDIO_SESSION_HEADER]: session!,
    'sec-fetch-site': 'same-origin',
    origin: `http://${STUDIO}`,
  }
  expect((await fetch(request(STUDIO, '/api/project/domains', { headers: own }))).status).toBe(200)
  const events = await fetch(request(STUDIO, '/api/events', { headers: own }))
  expect(events.status).toBe(200)
  expect(await firstFrame(events)).toStartWith('data: {"type":"hello"')
  // the page cannot mint a bootstrap of its own
  expect(
    (await fetch(request(STUDIO, SESSION_ROUTES.bootstrap, { method: 'POST', headers: own })))
      .status,
  ).toBe(401)
})

test('a replayed bootstrap is refused and hands nothing', async () => {
  const fetch = server(undefined, { token: TOKEN })
  const first = await load(fetch)
  expect(first.session).toBeString()
  const again = await load(fetch, first.bootstrap)
  expect(again.page.status).toBe(401)
  expect(again.page.headers.get('cache-control')).toBe('no-store')
  // its page goes on writing with its tab's session: a same-origin write keeps its real `Origin`
  expect(again.page.headers.get('referrer-policy')).toBe('same-origin')
  // under the page's own policy, as every shell is
  expect(again.page.headers.get('content-security-policy')).toBe(POLICY)
  expect(again.session).toBeUndefined()
  // the public page, as with no bootstrap: a reload that re-sent it goes on with its tab's session
  expect(again.html).toBe(PAGE)
  // an asset the page loads, the spent bootstrap carried on, is served
  const asset = await fetch(
    request(STUDIO, '/assets/index.js', {
      headers: { [STUDIO_BOOTSTRAP_HEADER]: first.bootstrap, 'sec-fetch-dest': 'script' },
    }),
  )
  expect(asset.status).toBe(200)
})

test("a launch hands every load the same session; another launch's, on another port, opens nothing here", async () => {
  const here = server(undefined, { token: TOKEN })
  const other = server(undefined, { token: TOKEN })
  const { session } = await load(other)
  // a reload, a second window
  expect((await load(other)).session).toBe(session)
  expect((await load(here)).session).not.toBe(session)
  const refused = await here(
    request(STUDIO, '/api/project/domains', { headers: { [STUDIO_SESSION_HEADER]: session! } }),
  )
  expect(refused.status).toBe(401)
})

test('an embedded Studio answers its reported origin only: another origin, a preview iframe, another name', async () => {
  const fetch = server(undefined, { token: TOKEN })
  const { session } = await load(fetch)
  const held = { [STUDIO_SESSION_HEADER]: session! }
  // a View preview on another loopback port, carrying a session it stole
  const preview = await fetch(
    request(STUDIO, '/api/project/domains', {
      headers: { ...held, 'sec-fetch-site': 'same-site', origin: 'http://127.0.0.1:5199' },
    }),
  )
  expect(preview.status).toBe(403)
  // a foreign site
  const foreign = await fetch(
    request(STUDIO, '/api/project/domains', {
      headers: { ...bearer, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
    }),
  )
  expect(foreign.status).toBe(403)
  // the same Studio under another loopback name than the one it reported
  for (const host of [`localhost:${PORT}`, `[::1]:${PORT}`]) {
    const renamed = await fetch(request(host, '/api/launch', { headers: bearer }))
    expect(renamed.status).toBe(403)
  }
  // a rebound page carrying the token is refused by the guard, before the gate
  const rebound = await fetch(
    request(REBOUND, '/api/launch', {
      headers: { ...bearer, 'sec-fetch-site': 'same-origin', origin: `http://${REBOUND}` },
    }),
  )
  expect(rebound.status).toBe(403)
})

test('the page says it has drawn, by POST and with its session', async () => {
  const fetch = server(undefined, { token: TOKEN })
  const { session } = await load(fetch)
  const own = { [STUDIO_SESSION_HEADER]: session! }
  expect((await fetch(request(STUDIO, SESSION_ROUTES.rendered, { method: 'POST' }))).status).toBe(
    401,
  )
  expect((await fetch(request(STUDIO, SESSION_ROUTES.rendered, { headers: own }))).status).toBe(405)
  expect(rendered).toBe(0)
  expect(
    (await fetch(request(STUDIO, SESSION_ROUTES.rendered, { method: 'POST', headers: own })))
      .status,
  ).toBe(204)
  expect(rendered).toBe(1)
})

test('a page says what it shows while its events stream is open, and nothing that is not one', async () => {
  const told: Array<StudioShown | null> = []
  const fetch = server(undefined, { project: null, shown: (shown) => told.push(shown) })
  const page = 'a-page-of-this-studio'
  const say = (body: unknown) => fetch(request(STUDIO, SESSION_ROUTES.shown, write(body)))
  expect((await fetch(request(STUDIO, SESSION_ROUTES.shown))).status).toBe(405)
  for (const wrong of [
    { page, shown: { mode: 'build', instance: 'staging' } },
    { page, shown: { mode: 'maybe' } },
    { page, shown: { mode: 'live', behind: [''] } },
    { page, shown: { mode: 'live', viewAs: 'Ada\n' } },
    { page: 'no', shown: null },
    { page, shown: null, more: true },
  ])
    expect((await say(wrong)).status).toBe(400)
  const live: StudioShown = {
    mode: 'live',
    instance: 'staging',
    viewAs: 'Ada',
    behind: ['crm.example'],
  }
  // said before any Project is open, and before the page's stream: heard once it opens
  expect((await say({ page, shown: live })).status).toBe(204)
  expect(told).toEqual([])
  const stream = await fetch(request(STUDIO, `/api/events?page=${page}`))
  expect(told).toEqual([live])
  await stream.body!.cancel()
  expect(told).toEqual([live, null])
  // a stream that names no page, or names one wrong, is no page's
  await (await fetch(request(STUDIO, '/api/events?page=x'))).body!.cancel()
  expect(told).toEqual([live, null])
})

test('the app asks for its close: granted at once with nothing under way, and taken back', async () => {
  const fetch = server(undefined, { token: TOKEN })
  const close = (init: RequestInit & { headers?: Record<string, string> } = {}) =>
    fetch(request(STUDIO, SESSION_ROUTES.close, { method: 'POST', ...init }))
  const granted = await close({ headers: bearer })
  expect(granted.status).toBe(200)
  expect(granted.headers.get('cache-control')).toBe('no-store')
  expect(await granted.json()).toEqual({ closing: true, work: [] })
  // nothing new starts while it holds
  expect(closingRefusal()).toBe(CLOSING)
  const back = await fetch(
    request(STUDIO, SESSION_ROUTES.close, { method: 'DELETE', headers: bearer }),
  )
  expect(back.status).toBe(204)
  expect(closingRefusal()).toBeUndefined()
  // a body says whether to interrupt, and nothing else
  for (const body of ['{"interrupt":"yes"}', '{"interrupt":true,"now":1}', '[]', 'not json'])
    expect((await close({ headers: bearer, body })).status).toBe(400)
  expect((await close({ headers: bearer, body: '{}' })).status).toBe(200)
  expect((await fetch(request(STUDIO, SESSION_ROUTES.close, { headers: bearer }))).status).toBe(405)
})

test('a close over work under way is refused, and changes nothing, until the app says to interrupt', async () => {
  const fetch = server(undefined, { token: TOKEN })
  work = [
    { kind: 'publish', domains: ['shop'] },
    { kind: 'agent-turn', count: 1 },
  ]
  const asked = await fetch(request(STUDIO, SESSION_ROUTES.close, { ...write({}, bearer) }))
  expect(asked.status).toBe(409)
  expect(await asked.json()).toEqual({ closing: false, work })
  expect(closingRefusal()).toBeUndefined()
  const interrupted = await fetch(
    request(STUDIO, SESSION_ROUTES.close, { ...write({ interrupt: true }, bearer) }),
  )
  expect(interrupted.status).toBe(200)
  // what the close cuts short
  expect(await interrupted.json()).toEqual({ closing: true, work })
  expect(closingRefusal()).toBe(CLOSING)
})

test("the close is the app's alone: a page, its session included, asks nothing", async () => {
  const fetch = server(undefined, { token: TOKEN })
  const { session } = await load(fetch)
  const own = {
    [STUDIO_SESSION_HEADER]: session!,
    'sec-fetch-site': 'same-origin',
    origin: `http://${STUDIO}`,
  }
  for (const headers of [own, {}]) {
    for (const method of ['POST', 'DELETE'])
      expect((await fetch(request(STUDIO, SESSION_ROUTES.close, { method, headers }))).status).toBe(
        401,
      )
  }
  expect(closingRefusal()).toBeUndefined()
  // a Studio started with no token has no app to ask it
  const open = await server()(request(STUDIO, SESSION_ROUTES.close, { method: 'POST' }))
  expect(open.status).toBe(404)
  expect(closingRefusal()).toBeUndefined()
})

test("the agent's bridge routes are left to their own grant", async () => {
  const fetch = server(undefined, { token: TOKEN })
  const bridge = await fetch(
    request(STUDIO, '/api/agent/bridge/domains', write({ token: 'no-such-grant' })),
  )
  // past the gate: the bridge itself answers, and refuses a call with no grant of its own
  expect((await bridge.json()).error).toBe('invalid or expired bridge token')
})

test('without a token, the Studio answers as it always has, and hands no session', async () => {
  const fetch = server()
  expect((await (await fetch(request(STUDIO, '/api/launch'))).json()).auth).toBe('none')
  const page = await fetch(request(STUDIO, '/', { headers: { [STUDIO_BOOTSTRAP_HEADER]: 'x' } }))
  expect(await page.text()).toBe(PAGE)
})

test('an API route that does not exist is told so', async () => {
  const missing = await server()(request(STUDIO, '/api/no-such-route'))
  expect(missing.status).toBe(404)
  expect((await missing.json()).error).toBeString()
})

test('with no Project open, only what opens one answers', async () => {
  const fetch = server(undefined, { project: null })
  expect(await (await fetch(request(STUDIO, '/api/launch'))).json()).toMatchObject({
    project: null,
    indexed: true,
  })
  expect((await fetch(request(STUDIO, '/api/ready'))).status).toBe(204)
  expect((await fetch(request(STUDIO, '/api/project/recent'))).status).toBe(200)
  for (const path of ['/api/project/domains', '/api/domain/x/layout', '/api/agent/sessions']) {
    const refused = await fetch(request(STUDIO, path))
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({
      error: 'No Project is open: open a folder first.',
      project: null,
    })
  }
  // the page itself still loads, to say so
  expect(await (await fetch(request(STUDIO, '/'))).text()).toBe(PAGE)
})

test('readiness waits for the index', async () => {
  expect((await server(undefined, { indexed: false })(request(STUDIO, '/api/ready'))).status).toBe(
    503,
  )
})
