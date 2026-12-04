/**
 * A Studio launched in process, its parent and its exit faked: it starts with no Project and
 * answers only what opens one, opens one, and stops as the contract says when its parent goes.
 * The real process, on a real pipe and real signals, is covered by ../index.test.ts.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DependencyState } from '../../shared/contracts/dependencies'
import type { bootDomain } from '../domain/boot'

import {
  launchProofText,
  SESSION_ROUTES,
  STUDIO_CHALLENGE_HEADER,
  STUDIO_CONTRACT,
  STUDIO_EXIT,
  STUDIO_LAUNCH_ENV,
  STUDIO_SECRET_PATTERN,
  STUDIO_TOKEN_ENV,
  type LaunchProof,
  type ServerReport,
} from '../../shared/contracts/launch'
import { allDomains, unregisterDomain } from '../domain/registry'
import { captureProcess, heldChildren } from '../process'
import { openWorkspace, quiesce } from '../workspace/open'
import { initWorkspaceRoot } from '../workspace/root'
import { type ParentLink } from './parent'
import { LaunchFailure, launchOptionsOf, startStudio, type RunningStudio } from './studio'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'studio-launch-home-')))
const homeBefore = process.env.ASTRALE_HOME
beforeAll(() => {
  process.env.ASTRALE_HOME = home
})
afterAll(() => {
  if (homeBefore === undefined) delete process.env.ASTRALE_HOME
  else process.env.ASTRALE_HOME = homeBefore
  rmSync(home, { recursive: true, force: true })
})

const made: string[] = []
const running: RunningStudio[] = []
afterEach(async () => {
  for (const studio of running.splice(0)) await studio.stop(0)
  await quiesce()
  for (const domain of allDomains()) unregisterDomain(domain.id)
  initWorkspaceRoot('')
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true })
})

/** A Project folder holding one Domain. */
function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-launch-')))
  made.push(root)
  const files = {
    'astrale.config.ts': `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`,
    'domain.ts': `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from './schema/index.js'
export default defineDomain({ schema, runtime: {} as never })
`,
    'schema/index.ts': 'export const schema = {}\n',
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  return root
}

const OK: DependencyState = {
  status: 'ok',
  installRoot: '/',
  lockfile: '/pnpm-lock.yaml',
  command: { cwd: '/', argv: ['pnpm', 'install', '--frozen-lockfile'] },
}

/** Booting, stood in for: a Domain comes online at once. */
const boot = (async (handle) => ({
  origin: handle.id,
  dependencies: OK,
  renderFingerprint: 'sha-test',
  stop: () => {},
})) as typeof bootDomain

const PROOF_KEY = 'k'.repeat(43)

/**
 * A parent the test ends by hand; the reports, the exits and the Views handed back the Studio
 * asked for, in order.
 */
function launched(target: string | null, token?: string, dist = join(tmpdir(), 'no-such-dist')) {
  let end: ((why: string) => void) | undefined
  const parent: ParentLink = { watch: (gone) => ((end = gone), () => (end = undefined)) }
  const exits: number[] = []
  const reports: ServerReport[] = []
  const steps: string[] = []
  const studio = startStudio(
    {
      target,
      port: 0,
      host: '127.0.0.1',
      dist,
      ...(token ? { token, proofKey: PROOF_KEY } : {}),
      embedded: token !== undefined,
      launch: token === undefined ? null : 'launch-7',
      open: false,
      parent: { stdin: false },
    },
    {
      parent,
      report: { send: (report) => reports.push(report) },
      exit: (code) => (exits.push(code), steps.push('exit')),
      releaseViews: async () => void steps.push('views'),
    },
  )
  running.push(studio)
  const get = (path: string, init: RequestInit = {}) => fetch(studio.url + path, init)
  return {
    studio,
    exits,
    reports,
    steps,
    get,
    parentGone: (why: string) => end?.(why),
    watched: () => !!end,
  }
}

test('a Studio launched with no Project answers only what opens one, then opens one', async () => {
  const { studio, get } = launched(null)
  expect(studio.url).toBe(`http://127.0.0.1:${studio.port}`)
  expect(await (await get('/api/launch')).json()).toEqual({
    contract: STUDIO_CONTRACT,
    launch: null,
    pid: process.pid,
    project: null,
    indexed: expect.any(Boolean),
    auth: 'none',
    work: [],
  })
  const refused = await get('/api/project/domains')
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({ project: null })
  expect((await get('/api/project/recent')).status).toBe(200)

  const folder = project()
  expect(await openWorkspace(folder, boot)).toEqual({ ok: true, root: folder, domains: 1 })
  expect((await (await get('/api/launch')).json()).project).toBe(folder)
  expect((await get('/api/project/domains')).status).toBe(200)
})

test('a folder that holds no Project is refused at launch, with the status that says so', () => {
  const empty = realpathSync(mkdtempSync(join(tmpdir(), 'studio-launch-empty-')))
  made.push(empty)
  let failure: unknown
  try {
    launched(empty)
  } catch (error) {
    failure = error
  }
  expect(failure).toBeInstanceOf(LaunchFailure)
  expect((failure as LaunchFailure).exit).toBe(STUDIO_EXIT.badFolder)
  expect((failure as LaunchFailure).message).toContain('No Astrale domains found')
})

test('a busy port is refused at launch, with the status that says so', () => {
  const first = launched(null)
  let failure: unknown
  try {
    startStudio(
      {
        target: null,
        port: first.studio.port,
        host: '127.0.0.1',
        dist: tmpdir(),
        embedded: false,
        launch: null,
        open: false,
        parent: { stdin: false },
      },
      { parent: { watch: () => () => {} }, report: { send: () => {} }, exit: () => {} },
    )
  } catch (error) {
    failure = error
  }
  expect((failure as LaunchFailure).exit).toBe(STUDIO_EXIT.portBusy)
})

test('the bound port, then the index, are reported on the private channel', async () => {
  const folder = project()
  const { studio, reports } = launched(folder)
  expect(studio.port).toBeGreaterThan(0)
  // the port, before anything is indexed
  expect(reports[0]).toEqual({ bound: { port: studio.port, pid: process.pid } })
  while (!reports.some((report) => 'indexed' in report)) await Bun.sleep(10)
  expect(reports.slice(1)).toEqual([
    { indexing: { done: 1, total: 1 } },
    { indexed: { failed: 0 } },
  ])
})

test('when the parent goes, the Views it opened are handed back, the port closes, every child is put down, and the Studio exits 0', async () => {
  const { studio, exits, steps, get, parentGone, watched, reports } = launched(null)
  expect(watched()).toBe(true)
  // a child the Studio holds, in a process group of its own, that would outlive it
  const child = captureProcess(['sleep', '30'], { timeoutMs: 60_000 })
  while (heldChildren() === 0) await Bun.sleep(5)

  parentGone('its app closed stdin')
  await studio.stop(STUDIO_EXIT.failed) // the stop under way, not a second one
  expect(exits).toEqual([STUDIO_EXIT.stopped])
  expect(steps).toEqual(['views', 'exit'])
  expect(watched()).toBe(false)
  expect(heldChildren()).toBe(0)
  expect((await child).exitCode).not.toBe(0)
  await expect(get('/api/launch')).rejects.toThrow()
  // the group was said held, then let go before the exit: the CLI has none left to put down
  const groups = reports.filter((report) => 'group' in report)
  expect(groups).toHaveLength(2)
  expect(groups[0]).toEqual({ group: { held: expect.any(Number) } })
  expect(groups[1]).toEqual({
    group: { released: (groups[0] as { group: { held: number } }).group.held },
  })
})

test('a Studio stopping starts no child: one asked for meanwhile is refused', async () => {
  const { studio } = launched(null)
  const stopping = studio.stop(STUDIO_EXIT.stopped)
  expect(await captureProcess(['sleep', '30'], { timeoutMs: 60_000 })).toMatchObject({
    exitCode: -1,
    spawnError: expect.stringContaining('stopping'),
  })
  await stopping
  expect(heldChildren()).toBe(0)
})

test('an embedded Studio is guarded from the first request, and answers its own launch', async () => {
  const token = 'a-launch-token-of-at-least-32-characters'
  const { studio, get } = launched(null, token)
  expect((await get('/api/launch')).status).toBe(401)
  const launch = await get('/api/launch', { headers: { authorization: `Bearer ${token}` } })
  expect(await launch.json()).toMatchObject({ auth: 'token', launch: 'launch-7' })
  // the origin it reports, and no other loopback name
  const renamed = await fetch(`http://localhost:${studio.port}/api/launch`, {
    headers: { authorization: `Bearer ${token}` },
  }).catch(() => undefined)
  if (renamed) expect(renamed.status).toBe(403)
})

test('an embedded Studio proves itself without the token, and hands the page’s bootstrap on the channel', async () => {
  const token = 'a-launch-token-of-at-least-32-characters'
  const dist = realpathSync(mkdtempSync(join(tmpdir(), 'studio-launch-dist-')))
  made.push(dist)
  writeFileSync(join(dist, 'index.html'), '<!doctype html><html><head></head><body></body></html>')
  const { studio, get, reports } = launched(null, token, dist)
  const challenge = 'c'.repeat(32)
  const proof = await get(SESSION_ROUTES.proof, {
    headers: { [STUDIO_CHALLENGE_HEADER]: challenge },
  })
  expect(proof.status).toBe(200)
  expect(proof.headers.get('cache-control')).toBe('no-store')
  const answer = (await proof.json()) as LaunchProof
  const { proof: given, ...claims } = answer
  expect(claims).toEqual({
    contract: STUDIO_CONTRACT,
    launch: 'launch-7',
    pid: process.pid,
    port: studio.port,
    indexed: expect.any(Boolean),
    auth: 'token',
  })
  expect(given).toBe(
    createHmac('sha256', PROOF_KEY).update(launchProofText(claims, challenge)).digest('base64url'),
  )
  // a challenge that is not one, or another method, proves nothing
  expect((await get(SESSION_ROUTES.proof)).status).toBe(400)
  expect(
    (await get(SESSION_ROUTES.proof, { headers: { [STUDIO_CHALLENGE_HEADER]: 'short' } })).status,
  ).toBe(400)
  expect((await get(SESSION_ROUTES.proof, { method: 'POST' })).status).toBe(405)
  // indexed (no Project: at once), with the page's first bootstrap
  while (!reports.some((report) => 'indexed' in report)) await Bun.sleep(10)
  const indexed = reports.find((report) => 'indexed' in report) as {
    indexed: { failed: number; bootstrap: string }
  }
  expect(indexed.indexed.bootstrap).toMatch(STUDIO_SECRET_PATTERN)
  // a page of the app tells it has committed its first screen, then painted it
  const entered = await get('/', {
    headers: { 'x-astrale-studio-bootstrap': indexed.indexed.bootstrap, accept: 'text/html' },
  })
  const session = /content="([A-Za-z0-9_-]{43})"/.exec(await entered.text())?.[1]
  expect(session).toBeString()
  for (const route of [SESSION_ROUTES.committed, SESSION_ROUTES.rendered])
    expect(
      (
        await get(route, {
          method: 'POST',
          headers: { 'x-astrale-studio-session': session!, 'sec-fetch-site': 'same-origin' },
        })
      ).status,
    ).toBe(204)
  expect(reports.filter((report) => 'committed' in report || 'rendered' in report)).toEqual([
    { committed: true },
    { rendered: true },
  ])
})

test('a Studio without a key answers no proof', async () => {
  const { get } = launched(null)
  expect(
    (await get(SESSION_ROUTES.proof, { headers: { [STUDIO_CHALLENGE_HEADER]: 'c'.repeat(32) } }))
      .status,
  ).toBe(404)
})

test('a token in the environment is refused, and leaves it: the token comes on the channel', () => {
  const env: NodeJS.ProcessEnv = { [STUDIO_TOKEN_ENV]: 'x'.repeat(32) }
  let failure: unknown
  try {
    launchOptionsOf(['--no-project', '--report', '3', '--embedded'], env)
  } catch (error) {
    failure = error
  }
  expect((failure as LaunchFailure).exit).toBe(STUDIO_EXIT.tokenMissing)
  expect((failure as LaunchFailure).message).not.toContain('x'.repeat(32))
  expect(env[STUDIO_TOKEN_ENV]).toBeUndefined()
  // nothing in the arguments or the environment sets one
  expect(launchOptionsOf(['--report', '3', '--embedded'], {})).not.toHaveProperty('token')
})

test('the launch reads its target, port, channel and parent from its arguments', () => {
  expect(
    launchOptionsOf(['/p', '--port', '0', '--report', '3', '--parent', 'stdin'], {
      [STUDIO_LAUNCH_ENV]: 'gen-2',
    }),
  ).toMatchObject({
    target: '/p',
    port: 0,
    launch: 'gen-2',
    parent: { stdin: true, channel: 3 },
    open: false,
    embedded: false,
  })
  expect(launchOptionsOf(['--workspace', '/w', '--open'], {})).toMatchObject({
    target: '/w',
    open: true,
    launch: null,
    parent: { stdin: false },
  })
  expect(launchOptionsOf([], {}).target).toBe(process.cwd())
})

test('a launch that cannot be what it asks for is refused, with the status that says so', () => {
  const refusals: [string[], NodeJS.ProcessEnv, number][] = [
    // an embedded server reads its token on the channel: it needs one
    [['--embedded'], {}, STUDIO_EXIT.usage],
    [['--embedded', '--report', '3'], { DOMAIN_STUDIO_DEV: '1' }, STUDIO_EXIT.usage],
    [[], { [STUDIO_LAUNCH_ENV]: 'not a generation' }, STUDIO_EXIT.usage],
    [['--report', '1'], {}, STUDIO_EXIT.usage],
    [['--port', '70000'], {}, STUDIO_EXIT.usage],
    [['--port', 'any'], {}, STUDIO_EXIT.usage],
  ]
  for (const [argv, env, exit] of refusals) {
    let failure: unknown
    try {
      launchOptionsOf(argv, { ...env })
    } catch (error) {
      failure = error
    }
    expect([argv, (failure as LaunchFailure).exit]).toEqual([argv, exit])
  }
  expect(launchOptionsOf(['--embedded', '--report', '3'], {}).embedded).toBe(true)
})
