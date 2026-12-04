/**
 * The launch token's gate on its own: a bootstrap loads once and only while it is fresh, only the
 * token mints one, each launch has its own session, and a Studio with no token lets everything
 * through to the guard. The gate inside the whole request handler is covered by serve.test.ts.
 */
import { expect, test } from 'bun:test'

import {
  SESSION_ROUTES,
  STUDIO_BOOTSTRAP_HEADER,
  STUDIO_BOOTSTRAP_TTL_MS,
  STUDIO_SESSION_HEADER,
} from '../../shared/contracts/launch'
import { sessionGate, type SessionGate } from './session'

const TOKEN = 'a-launch-token-of-at-least-32-characters'
const BASE = 'http://127.0.0.1:4319'
const bearer = { authorization: `Bearer ${TOKEN}` }

function call(gate: SessionGate, path: string, init: RequestInit = {}) {
  const req = new Request(BASE + path, init)
  return gate.admit(req, new URL(req.url))
}

/** A document load, carrying `bootstrap` when given; `dest` is what the browser says it loads. */
function load(gate: SessionGate, bootstrap?: string, dest?: string) {
  return gate.enter(
    new Request(`${BASE}/`, {
      headers: {
        ...(bootstrap === undefined ? {} : { [STUDIO_BOOTSTRAP_HEADER]: bootstrap }),
        ...(dest === undefined ? {} : { 'sec-fetch-dest': dest }),
      },
    }),
  )
}

/** The session a fresh bootstrap's load is handed. */
function sessionOf(gate: SessionGate): string {
  const entered = load(gate, gate.bootstrap().bootstrap)
  if ('refused' in entered || entered.session === undefined) throw new Error('not entered')
  return entered.session
}

test('without a token, the gate admits everything, hands no session and mints no bootstrap', () => {
  const gate = sessionGate({ token: undefined })
  expect(gate.guarded).toBe(false)
  for (const path of ['/api/launch', '/api/events', SESSION_ROUTES.bootstrap])
    expect(call(gate, path)).toBeUndefined()
  expect(load(gate, 'anything')).toEqual({})
  expect(() => gate.bootstrap()).toThrow()
})

test('a bootstrap loads once, and only while it is fresh', () => {
  let now = 1_000
  const gate = sessionGate({ token: TOKEN, now: () => now })
  const first = gate.bootstrap()
  expect(first.expiresInMs).toBe(STUDIO_BOOTSTRAP_TTL_MS)
  const entered = load(gate, first.bootstrap)
  expect('session' in entered && typeof entered.session).toBe('string')
  // replayed
  const replayed = load(gate, first.bootstrap)
  expect(replayed).toEqual({ refused: true })

  // expired
  const stale = gate.bootstrap()
  now += STUDIO_BOOTSTRAP_TTL_MS
  const late = load(gate, stale.bootstrap)
  expect(late).toEqual({ refused: true })
  // a fresh one still does
  expect('session' in load(gate, gate.bootstrap().bootstrap)).toBe(true)
})

test('a bootstrap never given, or the token itself, loads nothing; no bootstrap loads the bare page', () => {
  const gate = sessionGate({ token: TOKEN })
  for (const forged of ['', 'not-a-bootstrap', TOKEN]) {
    const entered = load(gate, forged)
    expect(entered).toEqual({ refused: true })
  }
  expect(load(gate)).toEqual({})
})

test('a bootstrap is read on a document navigation only: an asset, a frame or a fetch neither spends nor is refused it', () => {
  const gate = sessionGate({ token: TOKEN })
  const { bootstrap } = gate.bootstrap()
  for (const dest of ['script', 'style', 'image', 'iframe', 'empty'])
    expect([dest, load(gate, bootstrap, dest)]).toEqual([dest, {}])
  expect('session' in load(gate, bootstrap, 'document')).toBe(true)
  // spent, then carried on by every later request: assets still load, a navigation is refused
  expect(load(gate, bootstrap, 'script')).toEqual({})
  expect(load(gate, bootstrap, 'document')).toEqual({ refused: true })
})

test('a bootstrap is read on a GET of the entry document alone: another path or method neither spends nor is refused it', () => {
  const gate = sessionGate({ token: TOKEN })
  const { bootstrap } = gate.bootstrap()
  const headers = { [STUDIO_BOOTSTRAP_HEADER]: bootstrap }
  for (const [path, method] of [
    ['/index.html', 'GET'],
    ['/assets/index.js', 'GET'],
    ['/schema', 'GET'],
    ['/', 'POST'],
    ['/', 'HEAD'],
  ] as const)
    expect([path, method, gate.enter(new Request(`${BASE}${path}`, { method, headers }))]).toEqual([
      path,
      method,
      {},
    ])
  // still unspent: the entry document's GET takes it
  expect('session' in gate.enter(new Request(`${BASE}/`, { headers }))).toBe(true)
})

test('only the token mints a bootstrap, and only by POST', async () => {
  const gate = sessionGate({ token: TOKEN })
  expect(call(gate, SESSION_ROUTES.bootstrap, { method: 'POST' })!.status).toBe(401)
  const session = sessionOf(gate)
  // a page's session is not the token
  expect(
    call(gate, SESSION_ROUTES.bootstrap, {
      method: 'POST',
      headers: { [STUDIO_SESSION_HEADER]: session },
    })!.status,
  ).toBe(401)
  expect(call(gate, SESSION_ROUTES.bootstrap, { headers: bearer })!.status).toBe(405)
  const minted = call(gate, SESSION_ROUTES.bootstrap, { method: 'POST', headers: bearer })!
  expect(minted.status).toBe(200)
  expect(minted.headers.get('cache-control')).toBe('no-store')
  const { bootstrap } = (await minted.json()) as { bootstrap: string }
  expect('session' in load(gate, bootstrap)).toBe(true)
})

test('a launch holds a few bootstraps at once; the oldest goes first', () => {
  const gate = sessionGate({ token: TOKEN })
  const held = Array.from({ length: 9 }, () => gate.bootstrap().bootstrap)
  expect('refused' in load(gate, held[0])).toBe(true)
  expect('session' in load(gate, held[8])).toBe(true)
})

test('the API answers the token and the session, and nothing else', () => {
  const gate = sessionGate({ token: TOKEN })
  const session = sessionOf(gate)
  expect(call(gate, '/api/launch', { headers: bearer })).toBeUndefined()
  expect(call(gate, '/api/events', { headers: { [STUDIO_SESSION_HEADER]: session } })).toBe(
    undefined,
  )
  const none = call(gate, '/api/launch')!
  expect(none.status).toBe(401)
  expect(none.headers.get('cache-control')).toBe('no-store')
  for (const headers of [
    { authorization: 'Bearer not-this-token' } as Record<string, string>,
    { authorization: `Bearer ${session}` },
    { [STUDIO_SESSION_HEADER]: TOKEN },
  ])
    expect(call(gate, '/api/launch', { headers })!.status).toBe(401)
})

test('each launch has its own session; one launch’s session opens no other', () => {
  const first = sessionGate({ token: TOKEN })
  const second = sessionGate({ token: TOKEN })
  const held = sessionOf(first)
  // a launch hands the same session to every load: a reload, a second window
  expect(sessionOf(first)).toBe(held)
  expect(sessionOf(second)).not.toBe(held)
  expect(call(second, '/api/launch', { headers: { [STUDIO_SESSION_HEADER]: held } })!.status).toBe(
    401,
  )
})

test('the bridge routes pass on their own grant', () => {
  const gate = sessionGate({ token: TOKEN })
  expect(call(gate, '/api/agent/bridge/domains', { method: 'POST' })).toBeUndefined()
  expect(call(gate, '/api/agent/sessions')!.status).toBe(401)
})

test('a page asking for HTML is told in words; nothing it is told carries a secret', async () => {
  const gate = sessionGate({ token: TOKEN, secret: () => 'the-session-secret' })
  const page = call(gate, '/api/launch', { headers: { accept: 'text/html' } })!
  expect(page.headers.get('content-type')).toContain('text/html')
  expect(await page.text()).toContain('This Studio answers the app that started it.')
  const wrong = call(gate, '/api/launch', { headers: { authorization: 'Bearer nope' } })!
  const said = await wrong.text()
  expect(JSON.parse(said)).toEqual({
    error: 'This credential is not this Studio’s.',
    session: true,
  })
  expect(said).not.toContain(TOKEN)
  expect(said).not.toContain('the-session-secret')
})
