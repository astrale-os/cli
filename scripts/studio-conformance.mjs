#!/usr/bin/env node
/**
 * The embedding contract, checked against a real `astrale` the way an app runs it
 * (studio/README.md, "Embedding"). Self-contained Node, so the app's repository can run it
 * against the binary it bundles:
 *
 *   node studio-conformance.mjs [--timeout <s>] [--json] -- <astrale command…>
 *
 * e.g. `-- ./binaries/astrale` or `-- bun bin/astrale.ts`; `studio --embedded` is appended. Each
 * launch runs on a home of its own. Exit 0 when every check holds, 1 otherwise; `--json` prints
 * the checks as one JSON object on stdout.
 *
 * Three launches: one driven from hello to the end of its stdin, one whose CLI is killed outright
 * once ready, one refused for want of a token.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The contract this script checks. */
export const CONTRACT = 1
const TOKEN_ENV = 'ASTRALE_STUDIO_TOKEN'
const LAUNCH_ENV = 'ASTRALE_STUDIO_LAUNCH'
const BOOTSTRAP_HEADER = 'x-astrale-studio-bootstrap'
const SESSION_HEADER = 'x-astrale-studio-session'
const SESSION_META = /<meta name="astrale-studio-session" content="([^"]+)">/
const EVENT_MAX_BYTES = 4096
const PHASES = new Set(['assets', 'server', 'index'])

/** One launch of `command studio --embedded`: its events as they come, its stderr, its end. */
function launch(command, { token, generation, home }) {
  const env = { ...process.env, ASTRALE_HOME: home, ASTRALE_TELEMETRY: '0' }
  delete env[TOKEN_ENV]
  delete env[LAUNCH_ENV]
  // the agents are left to the PATH: nothing is downloaded into a home of its own
  env.DOMAIN_STUDIO_CLAUDE_BIN ??= 'claude'
  env.DOMAIN_STUDIO_CODEX_BIN ??= 'codex'
  if (token !== undefined) env[TOKEN_ENV] = token
  env[LAUNCH_ENV] = generation
  const [file, ...args] = command
  const child = spawn(file, [...args, 'studio', '--embedded'], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const events = []
  const malformed = []
  const waiting = new Set()
  let stdout = ''
  let pending = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stdout += chunk
    pending += chunk
    for (let at = pending.indexOf('\n'); at >= 0; at = pending.indexOf('\n')) {
      const line = pending.slice(0, at)
      pending = pending.slice(at + 1)
      let event
      try {
        event = JSON.parse(line)
      } catch {
        malformed.push(line)
        continue
      }
      if (Buffer.byteLength(line) > EVENT_MAX_BYTES) malformed.push(line.slice(0, 200))
      events.push(event)
      for (const wake of waiting) wake()
    }
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
  let status
  const exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => {
      status = code ?? signal
      for (const wake of waiting) wake()
      resolve(status)
    }),
  )
  /** The first event named `name` within `ms`, else undefined. */
  const next = (name, ms) =>
    new Promise((resolve) => {
      const look = () => {
        const found = events.find((event) => event?.event === name)
        if (found || status !== undefined) {
          waiting.delete(look)
          clearTimeout(timer)
          resolve(found)
        }
      }
      const timer = setTimeout(() => {
        waiting.delete(look)
        resolve(undefined)
      }, ms)
      waiting.add(look)
      look()
    })
  return {
    child,
    events,
    malformed,
    next,
    exited,
    stdout: () => stdout,
    stderr: () => stderr,
    /** the exit status within `ms`, else undefined (the process is then killed) */
    exitWithin: async (ms) => {
      let timer
      const late = new Promise((resolve) => (timer = setTimeout(resolve, ms)))
      const code = await Promise.race([exited, late])
      clearTimeout(timer)
      if (code === undefined) child.kill('SIGKILL')
      return code
    },
  }
}

/** One request to the Studio, its Host and headers as given; `stream` reads the first chunk only. */
function ask(port, path, { method = 'GET', headers = {}, stream = false } = {}) {
  return new Promise((resolve) => {
    const req = request(
      { host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          body += chunk
          if (stream) {
            res.destroy()
            resolve({ status: res.statusCode, headers: res.headers, body })
          }
        })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
        res.on('error', () => resolve({ status: res.statusCode, headers: res.headers, body }))
      },
    )
    req.setTimeout(10_000, () => req.destroy(new Error('timed out')))
    req.on('error', (error) => resolve({ status: 0, error: error.message, headers: {}, body: '' }))
    req.end(method === 'POST' ? '' : undefined)
  })
}

/** Whether `pid` is a process. */
function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** Within `ms`, `pid` is gone. */
async function goneWithin(pid, ms) {
  const deadline = Date.now() + ms
  while (alive(pid)) {
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return true
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Check the contract against `command`. Answers every check, held or not; `log` hears each as it
 * is decided.
 */
export async function conform(command, { timeoutMs = 120_000, log = () => {} } = {}) {
  const checks = []
  const check = (name, ok, detail) => {
    const result = { name, ok: Boolean(ok), ...(ok || detail === undefined ? {} : { detail }) }
    checks.push(result)
    log(result)
    return Boolean(ok)
  }
  const homes = []
  const home = () => {
    const path = mkdtempSync(join(tmpdir(), 'astrale-studio-conformance-'))
    homes.push(path)
    return path
  }
  const started = []
  try {
    // 1. A launch driven from hello to the end of its stdin.
    const token = randomBytes(32).toString('base64url')
    const generation = `conformance-${randomBytes(6).toString('hex')}`
    const studio = launch(command, { token, generation, home: home() })
    started.push(studio)
    const hello = await studio.next('hello', timeoutMs)
    check('hello is the first event', studio.events[0]?.event === 'hello', studio.events[0])
    check(`hello keeps contract ${CONTRACT}`, hello?.contract === CONTRACT, hello)
    check('hello names its CLI version', typeof hello?.cli === 'string', hello)
    check('hello names the process the app started', hello?.pid === studio.child.pid, hello)

    const ready = await studio.next('ready', timeoutMs)
    if (!check('ready comes before the timeout', ready, studio.stderr().slice(-2_000)))
      return checks
    const listening = studio.events.find((event) => event.event === 'listening')
    const order = studio.events.map((event) => event.event)
    check(
      'listening comes before ready, with the same origin and server',
      listening &&
        order.indexOf('listening') < order.indexOf('ready') &&
        listening.url === ready.url &&
        listening.port === ready.port &&
        listening.server === ready.server,
      { listening, ready: { ...ready, bootstrap: '…' } },
    )
    check(
      'every progress event names a known phase',
      studio.events
        .filter((event) => event.event === 'progress')
        .every((event) => PHASES.has(event.phase)),
    )
    check(
      'ready says the contract, origin, processes and the one-use bootstrap',
      ready.contract === CONTRACT &&
        ready.url === `http://127.0.0.1:${ready.port}` &&
        Number.isInteger(ready.port) &&
        ready.pid === studio.child.pid &&
        Number.isInteger(ready.server) &&
        ready.mode === 'prod' &&
        ready.workspace === null &&
        typeof ready.bootstrap === 'string',
      { ...ready, bootstrap: typeof ready.bootstrap },
    )
    const { port } = ready
    const bearer = { authorization: `Bearer ${token}` }

    const none = await ask(port, '/api/launch')
    check('the API refuses a request without credentials (401)', none.status === 401, none.status)
    const wrong = await ask(port, '/api/launch', { headers: { authorization: 'Bearer not-it' } })
    check('the API refuses another token (401)', wrong.status === 401, wrong.status)
    const own = await ask(port, '/api/launch', { headers: bearer })
    let state = {}
    try {
      state = JSON.parse(own.body)
    } catch {}
    check(
      'the API answers the token with this launch',
      own.status === 200 &&
        state.contract === CONTRACT &&
        state.launch === generation &&
        state.pid === ready.server &&
        state.auth === 'token' &&
        state.project === null,
      { status: own.status, state },
    )
    const renamed = await ask(port, '/api/launch', {
      headers: { ...bearer, host: `localhost:${port}` },
    })
    check(
      'the Studio refuses another name for its origin (403)',
      renamed.status === 403,
      renamed.status,
    )
    const foreign = await ask(port, '/api/launch', {
      headers: { ...bearer, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    })
    check('the Studio refuses another origin (403)', foreign.status === 403, foreign.status)
    const preview = await ask(port, '/api/launch', {
      headers: { ...bearer, origin: `http://127.0.0.1:${port + 1}`, 'sec-fetch-site': 'same-site' },
    })
    check(
      'the Studio refuses a page on another loopback port (403)',
      preview.status === 403,
      preview.status,
    )

    const page = await ask(port, '/', {
      headers: { [BOOTSTRAP_HEADER]: ready.bootstrap, accept: 'text/html' },
    })
    const session = SESSION_META.exec(page.body)?.[1]
    check(
      'the bootstrap loads the page once, uncached, with its session',
      page.status === 200 && page.headers['cache-control'] === 'no-store' && session !== undefined,
      { status: page.status, cache: page.headers['cache-control'] },
    )
    const replayed = await ask(port, '/', { headers: { [BOOTSTRAP_HEADER]: ready.bootstrap } })
    check('a replayed bootstrap is refused (401)', replayed.status === 401, replayed.status)
    check('a replayed bootstrap hands no session', !SESSION_META.test(replayed.body))
    const bare = await ask(port, '/')
    check(
      'the page without a bootstrap holds no session',
      bare.status === 200 && !SESSION_META.test(bare.body),
      bare.status,
    )

    const held = { [SESSION_HEADER]: session ?? 'none' }
    const read = await ask(port, '/api/launch', { headers: held })
    check('the API answers the session', read.status === 200, read.status)
    const stranger = await ask(port, '/api/launch', {
      headers: { [SESSION_HEADER]: randomBytes(32).toString('base64url') },
    })
    check('the API refuses another session (401)', stranger.status === 401, stranger.status)
    const stream = await ask(port, '/api/events', { headers: held, stream: true })
    check(
      'the events stream answers the session',
      stream.status === 200 &&
        String(stream.headers['content-type']).startsWith('text/event-stream'),
      { status: stream.status, type: stream.headers['content-type'] },
    )
    const unstreamed = await ask(port, '/api/events', { stream: true })
    check(
      'the events stream refuses no credentials (401)',
      unstreamed.status === 401,
      unstreamed.status,
    )
    const pageMint = await ask(port, '/api/session/bootstrap', { method: 'POST', headers: held })
    check('a page cannot mint a bootstrap (401)', pageMint.status === 401, pageMint.status)
    const mint = await ask(port, '/api/session/bootstrap', { method: 'POST', headers: bearer })
    let minted = {}
    try {
      minted = JSON.parse(mint.body)
    } catch {}
    check(
      'the token mints another bootstrap',
      mint.status === 200 && typeof minted.bootstrap === 'string',
      mint.status,
    )

    const drawn = await ask(port, '/api/launch/rendered', { method: 'POST', headers: held })
    const rendered = drawn.status === 204 ? await studio.next('rendered', 5_000) : undefined
    check('the page’s first paint is heard as rendered', rendered !== undefined, drawn.status)

    check(
      'every event is one JSON line within 4096 bytes',
      studio.malformed.length === 0 &&
        studio.events.every((event) => isObject(event) && typeof event.event === 'string'),
      studio.malformed,
    )
    check(
      'every event names this launch',
      studio.events.every((event) => event.launch === generation),
      studio.events.map((event) => event.launch),
    )
    check('no error event', !studio.events.some((event) => event.event === 'error'))

    studio.child.stdin.end()
    const status = await studio.exitWithin(15_000)
    check('closing stdin stops the Studio, 0', status === 0, status)
    check('the server ends with it', await goneWithin(ready.server, 10_000), ready.server)
    const after = await ask(port, '/api/launch', { headers: bearer })
    check('the port is closed', after.status === 0, after.status)
    const secrets = [token, session, ready.bootstrap, minted.bootstrap].filter(Boolean)
    check(
      'no secret on stderr',
      secrets.every((secret) => !studio.stderr().includes(secret)),
    )
    check(
      'neither the token nor the session on stdout',
      [token, session].filter(Boolean).every((secret) => !studio.stdout().includes(secret)),
    )

    // 2. A CLI killed outright once ready.
    const killed = launch(command, {
      token: randomBytes(32).toString('base64url'),
      generation: `conformance-${randomBytes(6).toString('hex')}`,
      home: home(),
    })
    started.push(killed)
    const killedReady = await killed.next('ready', timeoutMs)
    if (check('a second launch is ready', killedReady, killed.stderr().slice(-2_000))) {
      killed.child.kill('SIGKILL')
      check(
        'a CLI killed outright leaves no server behind',
        await goneWithin(killedReady.server, 10_000),
        killedReady.server,
      )
    }

    // 3. A launch with no token.
    const refused = launch(command, {
      token: undefined,
      generation: `conformance-${randomBytes(6).toString('hex')}`,
      home: home(),
    })
    started.push(refused)
    const refusedStatus = await refused.exitWithin(timeoutMs)
    const error = refused.events.find((event) => event.event === 'error')
    check(
      'a launch without a token says hello, then STUDIO_TOKEN_MISSING, and exits 5',
      refused.events[0]?.event === 'hello' &&
        error?.code === 'STUDIO_TOKEN_MISSING' &&
        error?.exit === 5 &&
        refusedStatus === 5,
      { status: refusedStatus, events: refused.events },
    )
    return checks
  } finally {
    for (const studio of started) if (studio.child.exitCode === null) studio.child.kill('SIGKILL')
    for (const path of homes) rmSync(path, { recursive: true, force: true })
  }
}

async function main(argv) {
  const split = argv.indexOf('--')
  const flags = split < 0 ? [] : argv.slice(0, split)
  const command = split < 0 ? argv : argv.slice(split + 1)
  const json = flags.includes('--json')
  const at = flags.indexOf('--timeout')
  const timeoutMs = at < 0 ? 120_000 : Number(flags[at + 1]) * 1_000
  if (command.length === 0 || !(timeoutMs > 0)) {
    process.stderr.write(
      'usage: node studio-conformance.mjs [--timeout <s>] [--json] -- <astrale command…>\n',
    )
    return 2
  }
  const checks = await conform(command, {
    timeoutMs,
    log: json
      ? () => {}
      : (result) =>
          process.stdout.write(
            `${result.ok ? '✓' : '✗'} ${result.name}${result.ok ? '' : `: ${JSON.stringify(result.detail ?? null)}`}\n`,
          ),
  })
  const ok = checks.every((result) => result.ok)
  if (json) process.stdout.write(`${JSON.stringify({ contract: CONTRACT, ok, checks })}\n`)
  else process.stdout.write(`\n${ok ? 'conforms' : 'does not conform'} to contract ${CONTRACT}\n`)
  return ok ? 0 : 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = await main(process.argv.slice(2))
