/**
 * The live routes act as an instance's root: they answer only this Studio's page and clients that
 * are not browsers, behind the same guard and session as every route, and they refuse any input
 * that is not a read before anything runs.
 */
import { afterEach, expect, test } from 'bun:test'

import type {
  InstalledSchema,
  ReadFailure,
  StudioSchemaBundle,
} from '../../shared/contracts/schema'

import {
  STUDIO_BOOTSTRAP_HEADER,
  STUDIO_CONTRACT,
  STUDIO_SESSION_HEADER,
} from '../../shared/contracts/launch'
import { handleApi } from '../api'
import { sessionGate } from '../launch/session'
import { studioFetch } from '../serve'
import { disposeTestDomains, testDomain } from '../test-domain'
import { studioAudience } from './guard'
import { fileResponse, LIVE_CALLS, liveCallsOf, liveFileOf, unlikeInstalled } from './live'

afterEach(disposeTestDomains)

const PORT = 4319
const STUDIO = `127.0.0.1:${PORT}`

const post = (host: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://${host}${path}`, {
    method: 'POST',
    headers: { host, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

async function route(path: string, body: unknown) {
  const url = new URL(`http://${STUDIO}${path}`)
  return handleApi(post(STUDIO, path, body), url, () => {})
}

const count = {
  source: 'graph',
  method: 'count',
  input: { nodes: ['test.example:class.Task'] },
} as const

test('the reads a request names are each a read the Studio declares', () => {
  expect(liveCallsOf([count, { source: 'finder', method: 'domains' }])).toEqual([
    count,
    { source: 'finder', method: 'domains', input: {} },
  ])
  const refused = (calls: unknown) => (liveCallsOf(calls) as { problem?: string }).problem
  expect(refused([])).toBe(`1 to ${LIVE_CALLS} reads`)
  expect(refused(Array.from({ length: LIVE_CALLS + 1 }, () => count))).toBe('1 to 64 reads')
  expect(refused('graph.count')).toBe('1 to 64 reads')
  // a source or a method outside the reads, an inherited name among them
  expect(refused([{ source: 'kernel', method: 'call' }])).toBe('No source kernel.')
  expect(refused([{ source: '__proto__', method: 'count' }])).toBe('No source __proto__.')
  expect(refused([{ source: 'graph', method: 'mutate' }])).toBe('No read mutate of graph.')
  expect(refused([{ source: 'graph', method: 'query' }])).toBe('No read query of graph.')
  expect(refused([{ source: 'finder', method: 'constructor' }])).toBe(
    'No read constructor of finder.',
  )
  expect(refused([{ source: 'identities', method: 'toString' }])).toBe(
    'No read toString of identities.',
  )
  expect(refused([{ source: 'graph', method: 'count', input: ['n'] }])).toBe(
    'The input of graph.count is not an object.',
  )
  // one bad read refuses the request: nothing of it runs
  expect(refused([count, { source: 'graph', method: 'mutate' }])).toBe('No read mutate of graph.')
})

test('a live read names an instance and reads only: anything else is refused before it acts', async () => {
  for (const instance of ['', '-i', '--as=root', 'a b'])
    expect((await route('/api/live/read', { instance, calls: [count] }))?.status).toBe(400)
  const write = await route('/api/live/read', {
    instance: 'test-instance',
    calls: [{ source: 'graph', method: 'mutate', input: {} }],
  })
  expect(write?.status).toBe(400)
  expect(await write?.json()).toEqual({ error: 'No read mutate of graph.' })
})

test('a release names an instance and the identity it was viewed as: never its root', async () => {
  for (const body of [
    { instance: '-x', as: 'ada' },
    { instance: 'test-instance' },
    { instance: 'test-instance', as: '../ada' },
  ])
    expect((await route('/api/live/release', body))?.status).toBe(400)
  const released = await route('/api/live/release', { instance: 'test-instance', as: 'ada' })
  expect(released?.status).toBe(200)
  expect(await released?.json()).toEqual({ ok: true })
})

test('a file’s bytes are asked by an instance, a Node id and a Property key: nothing else', async () => {
  const property = 'test.example:class.Invoice.property.receipt'
  expect(liveFileOf({ instance: 'test-instance', as: 'ada', node: 'invoice-1', property })).toEqual(
    { instance: 'test-instance', as: 'ada', node: 'invoice-1', property },
  )
  const refused = (body: Record<string, unknown>) =>
    (liveFileOf({ instance: 'test-instance', ...body }) as { problem?: string }).problem
  expect(refused({ node: '../n', property })).toBe('"../n" is not a Node id')
  expect(refused({ node: 'n', property: 'receipt' })).toBe('"receipt" is not a Property key')
  expect(refused({ node: 'n', property: 'a:class.B.method.c' })).toBe(
    '"a:class.B.method.c" is not a Property key',
  )
  expect(refused({ instance: '-x', node: 'n', property })).toBeDefined()
  expect((await route('/api/live/file', { instance: '-x', node: 'n', property }))?.status).toBe(400)
})

test('a file’s bytes are served to be saved, never shown nor kept', async () => {
  const chunks = async function* () {
    yield new Uint8Array([1, 2])
    yield new Uint8Array([3])
  }
  for (const response of [
    fileResponse({ body: new Uint8Array([1, 2, 3]) }),
    fileResponse({ body: chunks(), length: 3 }),
  ]) {
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'content-length': '3',
    })
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3])
  }
})

test("a Domain's live Query names an instance and a Query it declares", async () => {
  const handle = testDomain()
  const path = `/api/domain/${encodeURIComponent(handle.id)}/live/query`
  expect((await route(path, { instance: '-x', query: 'tasks' }))?.status).toBe(400)
  const undeclared = await route(path, { instance: 'test-instance', query: 'tasks' })
  expect(undeclared?.status).toBe(400)
  expect(await undeclared?.json()).toEqual({ error: 'The Domain declares no Query tasks.' })
})

test('a Query is built from the code only while the instance runs the Schema the code declares', () => {
  const revision = `sha256:${'a'.repeat(64)}` as const
  const bundle = (input: Partial<StudioSchemaBundle>) =>
    ({ domainId: 'tasks', error: null, ...input }) as StudioSchemaBundle
  const draft = bundle({ schemaRevision: revision })
  const on = (installed: Partial<InstalledSchema>, error: ReadFailure | null = null) =>
    bundle({
      installed: { instance: 'demo', origin: 'tasks.example', ...installed },
      error,
    })
  expect(unlikeInstalled(draft, on({ revision }))).toBeUndefined()
  expect(unlikeInstalled(draft, on({ revision: `sha256:${'b'.repeat(64)}` }))).toEqual({
    ok: false,
    kind: 'differs',
    error: 'demo runs another version of this Domain.',
  })
  expect(unlikeInstalled(bundle({}), on({ revision }))?.kind).toBe('differs')
  const missing = { kind: 'instance', reason: 'not-installed', message: 'Not on demo.' } as const
  expect(unlikeInstalled(draft, on({}, missing))).toEqual({
    ok: false,
    kind: 'differs',
    error: 'Not on demo.',
  })
  const refused = { kind: 'instance', reason: 'unreachable', message: 'No answer.' } as const
  expect(unlikeInstalled(draft, on({}, refused))?.kind).toBe('refused')
})

const TOKEN = 'a-launch-token-of-at-least-32-characters'

/** This Studio's request handler: embedded when a token guards it, with a Project open or none. */
function studio(options: { token?: string; project?: string | null } = {}) {
  const gate = sessionGate({ token: options.token })
  const fetch = studioFetch({
    audience: () =>
      studioAudience({ port: PORT, boundHost: '127.0.0.1', only: options.token !== undefined }),
    session: () => gate,
    launch: () => ({
      contract: STUDIO_CONTRACT,
      launch: options.token === undefined ? null : 'launch-1',
      pid: process.pid,
      project: options.project === undefined ? '/a/project' : options.project,
      indexed: true,
      auth: gate.guarded ? 'token' : 'none',
      work: [],
    }),
    rendered: () => {},
    domains: () => [],
    notify: () => {},
    serveStatic: () => new Response('the page'),
  })
  return { fetch, gate }
}

/** Every live route, each with a body it would answer (after the guards) with a refusal. */
function liveRoutes(): [string, unknown][] {
  const handle = testDomain()
  return [
    ['/api/live/read', { instance: '-x', calls: [count] }],
    [`/api/domain/${encodeURIComponent(handle.id)}/live/query`, { instance: '-x', query: 'tasks' }],
    ['/api/live/release', { instance: '-x', as: 'ada' }],
    ['/api/live/file', { instance: '-x', node: 'n', property: 'a:class.B.property.c' }],
  ]
}

test('another site, a foreign origin or a rebound host never reaches a live route', async () => {
  const { fetch } = studio()
  for (const [path, body] of liveRoutes()) {
    for (const site of ['cross-site', 'same-site'])
      expect((await fetch(post(STUDIO, path, body, { 'sec-fetch-site': site }))).status).toBe(403)
    for (const origin of ['https://malicious.example', 'http://127.0.0.1:3000', 'null'])
      expect((await fetch(post(STUDIO, path, body, { origin }))).status).toBe(403)
    const rebound = `attacker.example:${PORT}`
    expect(
      (
        await fetch(
          post(rebound, path, body, {
            'sec-fetch-site': 'same-origin',
            origin: `http://${rebound}`,
          }),
        )
      ).status,
    ).toBe(403)
    // the page's own request reaches the route, which refuses the instance it names
    expect(
      (await fetch(post(STUDIO, path, body, { 'sec-fetch-site': 'same-origin' }))).status,
    ).toBe(400)
  }
})

test('embedded, a live route answers only the page an app loaded, or the app itself', async () => {
  const { fetch, gate } = studio({ token: TOKEN })
  const { bootstrap } = gate.bootstrap()
  const { session } = gate.enter(
    new Request(`http://${STUDIO}/`, { headers: { [STUDIO_BOOTSTRAP_HEADER]: bootstrap } }),
  )
  expect(session).toBeString()
  const page = { 'sec-fetch-site': 'same-origin', origin: `http://${STUDIO}` }
  for (const [path, body] of liveRoutes()) {
    // no session, another session, another token: refused before routing
    expect((await fetch(post(STUDIO, path, body, page))).status).toBe(401)
    expect(
      (await fetch(post(STUDIO, path, body, { ...page, [STUDIO_SESSION_HEADER]: 'not-it' })))
        .status,
    ).toBe(401)
    expect((await fetch(post(STUDIO, path, body, { authorization: 'Bearer not-it' }))).status).toBe(
      401,
    )
    // the host is pinned to the origin the launch reported, even on loopback
    const loopback = `localhost:${PORT}`
    expect(
      (
        await fetch(
          post(loopback, path, body, {
            [STUDIO_SESSION_HEADER]: session!,
            'sec-fetch-site': 'same-origin',
            origin: `http://${loopback}`,
          }),
        )
      ).status,
    ).toBe(403)
    // the session cannot be spent cross-site: the guard refuses first
    expect(
      (
        await fetch(
          post(STUDIO, path, body, {
            [STUDIO_SESSION_HEADER]: session!,
            'sec-fetch-site': 'cross-site',
            origin: 'https://malicious.example',
          }),
        )
      ).status,
    ).toBe(403)
    // the page's session and the app's token reach the route
    expect(
      (await fetch(post(STUDIO, path, body, { ...page, [STUDIO_SESSION_HEADER]: session! })))
        .status,
    ).toBe(400)
    expect(
      (await fetch(post(STUDIO, path, body, { authorization: `Bearer ${TOKEN}` }))).status,
    ).toBe(400)
  }
})

test('with no Project open, no live route runs', async () => {
  const { fetch } = studio({ project: null })
  for (const [path, body] of liveRoutes())
    expect(
      (await fetch(post(STUDIO, path, body, { 'sec-fetch-site': 'same-origin' }))).status,
    ).toBe(409)
})
