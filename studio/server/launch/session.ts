/**
 * The launch token: who may drive a Studio that an app started with one (`--embedded`).
 *
 * Without a token the Studio answers as it always has, on the guard alone (api/guard.ts). With
 * one, the guard runs first and answers only the reported origin, then every API request must
 * prove it comes from the app or from a page the app loaded:
 *
 * - `Authorization: Bearer <token>`: the app itself, and the CLI that launched the server.
 * - `x-astrale-studio-session: <session>`: a page. The app loads the page's document with a
 *   one-use bootstrap credential in `x-astrale-studio-bootstrap` (from the `ready` event, or
 *   `POST /api/session/bootstrap` with the bearer); the document that load answers carries the
 *   session in a `<meta>`, never cached and never in a URL. The page keeps it for its tab and
 *   sends it on every request, the events stream included. The session is a secret of this
 *   launch, not the token: the token never reaches the page.
 * - the agent's bridge routes carry their own run-scoped grant, checked by the routes themselves.
 *
 * No cookie is set: a cookie of one loopback port reaches every other, a View preview's included.
 * The page's files are public and hold no secret; a document loaded without a bootstrap is the
 * same files, without a session, and every request it makes is refused here (401).
 *
 * A bootstrap is read on a `GET` of the entry document only (`/`, as `ready`'s `url` names it, on a
 * navigation: `Sec-Fetch-Dest: document`, or a client that says nothing): an asset, another path,
 * a frame or a fetch that carries one, as a webview that sends the load's headers on everything
 * does, neither spends nor is refused it. A load whose bootstrap does not
 * hold is refused (401) and handed no session, with the page's public files as its body: a reload
 * that re-sent a spent bootstrap still shows the page, which goes on with the session its tab
 * already holds, or none.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import {
  SESSION_ROUTES,
  STUDIO_BOOTSTRAP_HEADER,
  STUDIO_BOOTSTRAP_TTL_MS,
  STUDIO_SESSION_HEADER,
  type StudioBootstrap,
} from '../../shared/contracts/launch'

/** Routes that carry their own grant, checked by the routes themselves. */
const OWN_GRANT = ['/api/agent/bridge/']

/** Bootstraps a launch keeps waiting at once; the oldest goes first. */
const MAX_BOOTSTRAPS = 8

export interface SessionGate {
  /** whether a token guards this Studio */
  readonly guarded: boolean
  /** an API request: the response to send instead of routing it, or nothing when it may be routed */
  admit(req: Request, url: URL): Response | undefined
  /**
   * a document load: `refused` when it presents a bootstrap that does not hold, else the session
   * to hand it, if any
   */
  enter(req: Request, url?: URL): { refused?: true; session?: string }
  /** a fresh one-use bootstrap, for the CLI's `ready` event */
  bootstrap(): StudioBootstrap
}

interface GateInput {
  token: string | undefined
  now?: () => number
  secret?: () => string
}

const randomSecret = () => randomBytes(32).toString('base64url')

/** Two secrets compared in constant time, whatever their lengths. */
function same(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(given), digest(expected))
}

/** The entry document's load: a GET of `/`, top-level, or by a client that does not say what it loads. */
function entryLoad(req: Request, url: URL): boolean {
  const dest = req.headers.get('sec-fetch-dest')
  return req.method === 'GET' && url.pathname === '/' && (dest === null || dest === 'document')
}

function bearerOf(req: Request): string | undefined {
  const header = req.headers.get('authorization') ?? ''
  return /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '').trim() : undefined
}

const NO_STORE = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }

function refused(req: Request, reason: string): Response {
  const page = (req.headers.get('accept') ?? '').includes('text/html')
  if (page)
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>Domain Studio</title>` +
        `<p style="font:14px system-ui;margin:3em">${reason}</p>`,
      { status: 401, headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE } },
    )
  return Response.json({ error: reason, session: true }, { status: 401, headers: NO_STORE })
}

const OPEN: SessionGate = {
  guarded: false,
  admit: () => undefined,
  enter: () => ({}),
  bootstrap: () => {
    throw new Error('A Studio without a launch token hands out no bootstrap.')
  },
}

/** The gate of a Studio launched with `token`, or an open one without it. */
export function sessionGate(input: GateInput): SessionGate {
  const { token } = input
  if (token === undefined) return OPEN
  const now = input.now ?? Date.now
  const mint = input.secret ?? randomSecret
  const session = mint()
  /** bootstraps waiting to be spent, by value, with when each expires; oldest first */
  const waiting = new Map<string, number>()

  const bootstrap = (): StudioBootstrap => {
    const at = now()
    for (const [held, expires] of waiting) if (expires <= at) waiting.delete(held)
    while (waiting.size >= MAX_BOOTSTRAPS) waiting.delete(waiting.keys().next().value!)
    const value = mint()
    waiting.set(value, at + STUDIO_BOOTSTRAP_TTL_MS)
    return { bootstrap: value, expiresInMs: STUDIO_BOOTSTRAP_TTL_MS }
  }

  /** Spend a bootstrap: it loads once, and only before it expires. */
  const spend = (value: string): boolean => {
    for (const [held, expires] of waiting)
      if (same(value, held)) {
        waiting.delete(held)
        return expires > now()
      }
    return false
  }

  return {
    guarded: true,
    bootstrap,
    enter(req, url = new URL(req.url)) {
      const presented = req.headers.get(STUDIO_BOOTSTRAP_HEADER)
      if (presented === null || !entryLoad(req, url)) return {}
      return spend(presented.trim()) ? { session } : { refused: true }
    },
    admit(req, url) {
      const bearer = bearerOf(req)
      const app = bearer !== undefined && same(bearer, token)

      if (url.pathname === SESSION_ROUTES.bootstrap) {
        if (req.method !== 'POST') return new Response(null, { status: 405, headers: NO_STORE })
        if (!app) return refused(req, 'A bootstrap is given to the launch token alone.')
        return Response.json(bootstrap(), { headers: NO_STORE })
      }
      // the close disposition is the app's: a page asks nothing of it, its session included
      if (url.pathname === SESSION_ROUTES.close && !app)
        return refused(req, 'A close is asked with the launch token alone.')
      if (app) return undefined
      const held = req.headers.get(STUDIO_SESSION_HEADER)
      if (held !== null && same(held.trim(), session)) return undefined
      if (OWN_GRANT.some((prefix) => url.pathname.startsWith(prefix))) return undefined
      return refused(
        req,
        bearer === undefined && held === null
          ? 'This Studio answers the app that started it.'
          : 'This credential is not this Studio’s.',
      )
    },
  }
}
