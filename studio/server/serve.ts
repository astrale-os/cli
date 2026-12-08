/**
 * The Studio server's request handler: the guard first, then for the API the launch token's gate,
 * this launch's state, readiness, the close disposition, the page's first-paint marker, what the
 * page shows, the events stream and the JSON API; for everything else the page, proxied to Vite under `--dev`,
 * else the built files, with the session a bootstrap hands it (launch/session.ts).
 *
 * While no Project is open, the API answers only what opens one; every other route is refused
 * (409), so nothing reads or writes in a folder nobody chose.
 */
import type { Notify } from './api/http'
import type { StaticFiles } from './api/static'
import type { PageReports } from './launch/pages'
import type { SessionGate } from './launch/session'

import {
  SESSION_ROUTES,
  STUDIO_CHALLENGE_HEADER,
  STUDIO_PAGE_PATTERN,
  STUDIO_SESSION_META,
  studioShownOf,
  type LaunchProof,
  type LaunchState,
  type StudioClose,
} from '../shared/contracts/launch'
import { isJsonRecord } from '../shared/json'
import { handleApi } from './api'
import { refusal, type Audience } from './api/guard'
import { sseResponse } from './api/sse'

interface StudioRoutes {
  /** who may drive the server; read per request, once the port is bound */
  readonly audience: () => Audience
  /** what a request must carry besides, when a launch token guards the Studio */
  readonly session: () => SessionGate
  /** this launch: its contract, its Project, whether it is indexed */
  readonly launch: () => LaunchState
  /** the proof this is the server the CLI started, for a challenge; none without a key */
  readonly proof?: (challenge: string) => LaunchProof | undefined
  /**
   * the close disposition the app asks for (`SESSION_ROUTES.close`), and takes back; a Studio
   * without a launch token has no app, and answers none
   */
  readonly close?: { ask(interrupt: boolean): StudioClose; takeBack(): void }
  /** a page of this launch has its first screen in the document */
  readonly committed?: () => void
  /** a page of this launch has painted its first screen */
  readonly rendered: () => void
  /** what the pages show: each says it (`SESSION_ROUTES.shown`) and holds its events stream */
  readonly pages?: PageReports
  /** the Domain ids the events stream greets with */
  readonly domains: () => string[]
  readonly notify: Notify
  /** the Vite dev server under `--dev` */
  readonly vite?: string
  readonly serveStatic: StaticFiles
}

/** The routes that answer while no Project is open: what opens one, and what says so. */
const WITHOUT_PROJECT = new Set(['/api/project/recent', '/api/project/pick', '/api/project/open'])

const NO_STORE = { 'cache-control': 'no-store' }

/** The markup a bootstrapped document carries its session in. A session is base64url. */
const sessionHead = (session: string) => `<meta name="${STUDIO_SESSION_META}" content="${session}">`

export function studioFetch(routes: StudioRoutes): (req: Request) => Promise<Response> {
  return async (req) => {
    const refused = refusal(req, routes.audience())
    if (refused) return refused
    const url = new URL(req.url)
    if (!url.pathname.startsWith('/api/')) return page(routes, req, url)
    // before the gate: the proof carries no credential, and hands none
    if (url.pathname === SESSION_ROUTES.proof) return proven(routes, req)

    const gated = routes.session().admit(req, url)
    if (gated) return gated
    const launch = routes.launch()
    if (url.pathname === '/api/launch') return Response.json(launch, { headers: NO_STORE })
    if (url.pathname === '/api/ready')
      return new Response(null, { status: launch.indexed ? 204 : 503, headers: NO_STORE })
    if (url.pathname === SESSION_ROUTES.close) return closed(routes, req)
    if (url.pathname === SESSION_ROUTES.committed || url.pathname === SESSION_ROUTES.rendered) {
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: NO_STORE })
      if (url.pathname === SESSION_ROUTES.committed) routes.committed?.()
      else routes.rendered()
      return new Response(null, { status: 204, headers: NO_STORE })
    }
    if (url.pathname === SESSION_ROUTES.shown) return shown(routes, req)
    if (url.pathname === '/api/events') {
      const page = url.searchParams.get('page')
      return sseResponse(
        routes.domains(),
        page !== null && STUDIO_PAGE_PATTERN.test(page) ? routes.pages?.opened(page) : undefined,
      )
    }
    if (launch.project === null && !WITHOUT_PROJECT.has(url.pathname))
      return Response.json(
        { error: 'No Project is open: open a folder first.', project: null },
        { status: 409, headers: NO_STORE },
      )
    const api = await handleApi(req, url, routes.notify)
    if (api) return api
    return Response.json({ error: `No route ${url.pathname}.` }, { status: 404, headers: NO_STORE })
  }
}

/** The proof for the challenge a request carries: 404 without a key, 400 for no challenge. */
function proven(routes: StudioRoutes, req: Request): Response {
  if (req.method !== 'GET') return new Response(null, { status: 405, headers: NO_STORE })
  if (routes.proof === undefined) return new Response(null, { status: 404, headers: NO_STORE })
  const answer = routes.proof(req.headers.get(STUDIO_CHALLENGE_HEADER) ?? '')
  if (answer === undefined)
    return Response.json(
      { error: 'No proof for this challenge.' },
      { status: 400, headers: NO_STORE },
    )
  return Response.json(answer, { headers: NO_STORE })
}

/** What a page shows now, `{ "page", "shown" }`: 204 once heard, 400 for anything else. */
async function shown(routes: StudioRoutes, req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: NO_STORE })
  let body: unknown
  try {
    body = await req.json()
  } catch {
    body = undefined
  }
  const said =
    isJsonRecord(body) &&
    Object.keys(body).length === 2 &&
    typeof body.page === 'string' &&
    STUDIO_PAGE_PATTERN.test(body.page)
      ? body.shown === null
        ? null
        : studioShownOf(body.shown)
      : undefined
  if (said === undefined)
    return Response.json(
      {
        error: 'A page says what it shows as `{ "page", "shown" }`, `shown` a StudioShown or null.',
      },
      { status: 400, headers: NO_STORE },
    )
  routes.pages?.shown((body as { page: string }).page, said)
  return new Response(null, { status: 204, headers: NO_STORE })
}

/**
 * The close disposition (shared/contracts/launch.ts, `StudioClose`): `POST` asks, answered 200
 * when the close is granted and 409 when work under way stands in its way; `DELETE` takes it back.
 */
async function closed(routes: StudioRoutes, req: Request): Promise<Response> {
  const close = routes.close
  if (close === undefined || !routes.session().guarded)
    return Response.json(
      { error: 'This Studio has no app to ask for its close.' },
      { status: 404, headers: NO_STORE },
    )
  if (req.method === 'DELETE') {
    close.takeBack()
    return new Response(null, { status: 204, headers: NO_STORE })
  }
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: NO_STORE })
  const text = await req.text()
  let interrupt = false
  if (text.trim() !== '') {
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      body = undefined
    }
    if (
      !isJsonRecord(body) ||
      Object.keys(body).some((key) => key !== 'interrupt') ||
      (body.interrupt !== undefined && typeof body.interrupt !== 'boolean')
    )
      return Response.json(
        { error: 'A close is asked with no body, or with `{ "interrupt": true | false }`.' },
        { status: 400, headers: NO_STORE },
      )
    interrupt = body.interrupt === true
  }
  const answer = close.ask(interrupt)
  return Response.json(answer, { status: answer.closing ? 200 : 409, headers: NO_STORE })
}

/**
 * The page: its files, and for a bootstrapped load the session it is handed. A load refused its
 * bootstrap is answered 401 with the same public files and no session (launch/session.ts).
 */
async function page(routes: StudioRoutes, req: Request, url: URL): Promise<Response> {
  const entry = routes.session().enter(req, url)
  if (entry.refused) {
    const shell = routes.serveStatic(url.pathname, req)
    const headers = new Headers(shell.headers)
    headers.set('cache-control', 'no-store')
    headers.set('referrer-policy', 'same-origin')
    return new Response(shell.body, { status: 401, headers })
  }
  if (routes.vite) {
    return fetch(routes.vite + url.pathname + url.search, {
      headers: req.headers,
      method: req.method,
    }).catch(() => new Response('Vite dev server not reachable', { status: 502 }))
  }
  return routes.serveStatic(
    url.pathname,
    req,
    entry.session === undefined ? undefined : sessionHead(entry.session),
  )
}
