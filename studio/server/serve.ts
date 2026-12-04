/**
 * The Studio server's request handler: the guard first, then for the API the launch token's gate,
 * this launch's state, readiness, the page's first-paint marker, the events stream and the JSON
 * API; for everything else the page, proxied to Vite under `--dev`, else the built files, with
 * the session a bootstrap hands it (launch/session.ts).
 *
 * While no Project is open, the API answers only what opens one; every other route is refused
 * (409), so nothing reads or writes in a folder nobody chose.
 */
import type { Notify } from './api/http'
import type { StaticFiles } from './api/static'
import type { SessionGate } from './launch/session'

import {
  SESSION_ROUTES,
  STUDIO_CHALLENGE_HEADER,
  STUDIO_SESSION_META,
  type LaunchProof,
  type LaunchState,
} from '../shared/contracts/launch'
import { handleApi } from './api'
import { refusal, type Audience } from './api/guard'
import { sseResponse } from './api/sse'

export interface StudioRoutes {
  /** who may drive the server; read per request, once the port is bound */
  readonly audience: () => Audience
  /** what a request must carry besides, when a launch token guards the Studio */
  readonly session: () => SessionGate
  /** this launch: its contract, its Project, whether it is indexed */
  readonly launch: () => LaunchState
  /** the proof this is the server the CLI started, for a challenge; none without a key */
  readonly proof?: (challenge: string) => LaunchProof | undefined
  /** a page of this launch has its first screen in the document */
  readonly committed?: () => void
  /** a page of this launch has painted its first screen */
  readonly rendered: () => void
  /** the Domain ids the events stream greets with */
  readonly domains: () => string[]
  readonly notify: Notify
  /** the Vite dev server under `--dev` */
  readonly vite?: string
  readonly serveStatic: StaticFiles
}

/** The routes that answer while no Project is open: what opens one, and what says so. */
const WITHOUT_PROJECT = new Set([
  '/api/workspace/recent',
  '/api/workspace/pick',
  '/api/workspace/open',
])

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
    if (url.pathname === SESSION_ROUTES.committed || url.pathname === SESSION_ROUTES.rendered) {
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: NO_STORE })
      if (url.pathname === SESSION_ROUTES.committed) routes.committed?.()
      else routes.rendered()
      return new Response(null, { status: 204, headers: NO_STORE })
    }
    if (url.pathname === '/api/events') return sseResponse(routes.domains())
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
    headers.set('referrer-policy', 'no-referrer')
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
