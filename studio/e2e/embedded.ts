/**
 * A Studio launched as an app launches it (`astrale studio --embedded`, studio/README.md
 * "Embedding"): the server holds this launch's token and answers its reported origin alone, a page
 * is loaded with a one-use bootstrap and sends the session it is handed on every request, and its
 * first screen is reported on the private channel the CLI reads.
 *
 * The server is started here as the CLI starts it: the grant goes on its channel (fd 3) and its
 * reports are read back from there. It serves the run's own client build, on the suite's fixture,
 * with a home of its own, so its machine state never meets the suite server's.
 */
import type { Page } from '@playwright/test'
import type { Socket } from 'node:net'

import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  SESSION_ROUTES,
  STUDIO_BOOTSTRAP_HEADER,
  serverReportOf,
  type ServerReport,
  type StudioBootstrap,
} from '../shared/contracts/launch'
import { studioRoot } from './dist'
import { fixture, studioEnv } from './studio-env'

/** The channel's descriptor in the server, as `astrale studio` hands it (`SERVER_CHANNEL_FD`). */
const CHANNEL_FD = 3

export interface EmbeddedStudio {
  /** `http://127.0.0.1:<port>`, the one origin it answers */
  readonly url: string
  /** a request of the app's own, carrying the launch token */
  app(path: string, init?: RequestInit): Promise<Response>
  /** how many reports the server has sent so far, to wait on the next ones from */
  heardSoFar(): number
  /** wait for a report of this kind among those sent after the first `since` */
  heard(kind: 'committed' | 'rendered', since: number): Promise<void>
  /** load the page as the app does: `/`, its navigation carrying a fresh bootstrap */
  load(page: Page): Promise<void>
  /** end the launch as the app does, by closing the channel, and wait for the server to go */
  stop(): Promise<void>
}

/** The Bun that runs this run's processes, by its path. */
function bunPath(): string {
  const found = spawnSync('bun', ['-e', 'process.stdout.write(process.execPath)'], {
    encoding: 'utf8',
  })
  if (found.status !== 0 || !found.stdout) throw new Error('bun is not on the PATH')
  return found.stdout
}

const keyOf = (report: ServerReport): string => Object.keys(report)[0]!

/**
 * Read the installed CLI's version before any page does. A page's first requests start together
 * (the engine, the agents, the browser), and on a 2-core runner they can hold a cold
 * `astrale --version` past the 5 s the runtime read allows: its 502 would count as a refused read.
 * The server keeps the version it reads for its installation (workspace/runtime.ts), so the page's
 * read answers from it. Only the CLI's own slowness (502) is read again; any other answer is the
 * launch's to explain.
 */
async function readVersionFirst(app: EmbeddedStudio['app']): Promise<void> {
  const deadline = Date.now() + 60_000
  for (;;) {
    const read = await app('/api/project/runtime')
    const body = await read.text()
    if (read.ok) return
    if (read.status !== 502 || Date.now() > deadline)
      throw new Error(`the embedded Studio reads no CLI version: HTTP ${read.status} ${body}`)
  }
}

export async function launchEmbedded(): Promise<EmbeddedStudio> {
  const bun = bunPath()
  const home = join(studioRoot, 'test-results', 'astrale-home-embedded')
  rmSync(home, { recursive: true, force: true })
  const token = randomBytes(24).toString('hex')
  const child = spawn(
    bun,
    [
      join(studioRoot, '..', 'src', 'studio-host', 'server.ts'),
      fixture,
      '--port',
      '0',
      '--report',
      String(CHANNEL_FD),
      '--embedded',
      '--no-open',
    ],
    {
      cwd: studioRoot,
      env: studioEnv({ executable: bun, home }),
      stdio: ['ignore', 'ignore', 'inherit', 'pipe'],
    },
  )
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve))
  const channel = child.stdio[CHANNEL_FD] as Socket
  channel.on('error', () => {})
  const proofKey = randomBytes(32).toString('base64url')
  channel.write(`${JSON.stringify({ grant: { token, proofKey } })}\n`)

  const reports: ServerReport[] = []
  const waiters = new Set<() => void>()
  let pending = ''
  channel.setEncoding('utf8')
  channel.on('data', (chunk: string) => {
    pending += chunk
    for (let at = pending.indexOf('\n'); at >= 0; at = pending.indexOf('\n')) {
      const line = pending.slice(0, at)
      pending = pending.slice(at + 1)
      let value: unknown
      try {
        value = JSON.parse(line)
      } catch {
        continue
      }
      const report = serverReportOf(value)
      if (report) reports.push(report)
    }
    for (const waiter of waiters) waiter()
  })

  /** The first report after `since` that `match` takes, within `ms`. */
  const next = <T>(
    since: number,
    match: (report: ServerReport) => T | undefined,
    what: string,
    ms: number,
  ): Promise<T> =>
    new Promise((resolve, reject) => {
      const look = () => {
        for (const report of reports.slice(since)) {
          const taken = match(report)
          if (taken !== undefined) {
            done()
            resolve(taken)
            return
          }
        }
      }
      const gone = () => {
        done()
        reject(new Error(`the embedded Studio ended before ${what}`))
      }
      const timer = setTimeout(() => {
        done()
        reject(new Error(`no ${what} within ${ms} ms; heard ${reports.map(keyOf).join(', ')}`))
      }, ms)
      const done = () => {
        clearTimeout(timer)
        waiters.delete(look)
        child.off('exit', gone)
      }
      waiters.add(look)
      child.once('exit', gone)
      look()
    })

  const stop = async () => {
    channel.end()
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    await exited
    clearTimeout(timer)
  }

  let port: number
  let first: string | undefined
  try {
    port = await next(0, (r) => ('bound' in r ? r.bound.port : undefined), 'bound', 60_000)
    // indexing the fixture extracts its Schema, cold on a fresh checkout
    first = await next(
      0,
      (r) => ('indexed' in r ? (r.indexed.bootstrap ?? '') : undefined),
      'indexed',
      180_000,
    )
  } catch (error) {
    await stop()
    throw error
  }
  if (!first) {
    await stop()
    throw new Error('the embedded Studio handed no bootstrap')
  }

  const url = `http://127.0.0.1:${port}`
  const app = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${token}`)
    if (init.body !== undefined && !headers.has('content-type'))
      headers.set('content-type', 'application/json')
    return fetch(url + path, { ...init, headers })
  }
  try {
    await readVersionFirst(app)
  } catch (error) {
    await stop()
    throw error
  }
  /** The bootstrap `ready` handed, then one minted with the token, as a second window's is. */
  const bootstrap = async (): Promise<string> => {
    if (first !== undefined) {
      const handed = first
      first = undefined
      return handed
    }
    const minted = await app(SESSION_ROUTES.bootstrap, { method: 'POST' })
    if (!minted.ok) throw new Error(`no bootstrap: HTTP ${minted.status}`)
    return ((await minted.json()) as StudioBootstrap).bootstrap
  }

  return {
    url,
    app,
    heardSoFar: () => reports.length,
    heard: (kind, since) =>
      next(since, (r) => (keyOf(r) === kind ? true : undefined), kind, 15_000).then(() => {}),
    async load(page) {
      // the app's webview sends it on the navigation; whatever else carries it neither spends it
      // nor is refused (launch/session.ts)
      await page.setExtraHTTPHeaders({ [STUDIO_BOOTSTRAP_HEADER]: await bootstrap() })
      await page.goto(`${url}/`)
      await page.setExtraHTTPHeaders({})
    },
    stop,
  }
}
