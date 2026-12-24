#!/usr/bin/env node
/**
 * The embedding contract, checked against a real `astrale` the way an app runs it (the README of
 * @astrale-os/studio, "Embedding"). Self-contained Node, so the app's repository can run it
 * against the binary it bundles:
 *
 *   node studio-conformance.mjs [--timeout <s>] [--json] -- <astrale command…>
 *
 * e.g. `-- ./binaries/astrale` or `-- bun bin/astrale.ts`; `studio …` is appended. Each launch
 * runs on a home of its own, and carries a marker of its own in its environment, by which what it
 * left behind is found. Exit 0 when every check holds, 1 otherwise; `--json` prints the checks as
 * one JSON object on stdout. No diagnostic carries a secret of a launch: each is redacted first.
 *
 * The launches:
 * 1. one driven as an app drives it: the token on stdin, the page loaded with its bootstrap, its
 *    first screen committed, a close asked and taken back, a Project opened through the API and
 *    heard as `workspace`, then ended by closing stdin;
 * 2. one whose CLI is killed outright once ready;
 * 3. four on a Project whose Schema never finishes loading, so the server holds work and is never
 *    ready: the CLI killed, the server killed, SIGTERM, and stdin closed, each before ready;
 * 4. the refusals: no token, a short one, one in the environment, an argument the command line
 *    refuses;
 * 5. a terminal's `studio --json`, which keeps the descriptor it always printed.
 *
 * Process inspection (who holds the token, what was left behind) reads `/proc` on Linux and
 * `ps -E` on macOS.
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The contract this script checks. */
export const CONTRACT = 5
const LAUNCH_ENV = 'ASTRALE_STUDIO_LAUNCH'
const BOOTSTRAP_HEADER = 'x-astrale-studio-bootstrap'
const SESSION_HEADER = 'x-astrale-studio-session'
const CHALLENGE_HEADER = 'x-astrale-studio-challenge'
const SESSION_META = /<meta name="astrale-studio-session" content="([^"]+)">/
const SECRET = /^[A-Za-z0-9_-]{43}$/
const EVENT_MAX_BYTES = 4096
const PHASES = new Set(['assets', 'server', 'index'])
/** how long a stop may take, from its asking to the CLI's exit (`STUDIO_STOP_MS.supervisorMs`) */
const STOP_MS = 5_000
/** how long a launch may go quiet before the CLI gives it up (`STUDIO_LAUNCH_BUDGET`) */
const BUDGET = { bindMs: 60_000, quietMs: 180_000 }
/** the origins a View preview may come from, and so the only ones the page frames */
const VIEW_ORIGINS = Array.from({ length: 20 }, (_, at) => `http://127.0.0.1:${4419 + at}`)
const CLOSE_ROUTE = '/api/launch/close'
/** the environment variable each launch's processes carry, to find any left behind */
const MARKER = 'ASTRALE_STUDIO_CONFORMANCE'
const EXIT = { stopped: 0, failed: 1, usage: 2, tokenMissing: 5, terminated: 143 }

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isInt = (value) => Number.isInteger(value)
const isCount = (value) => isInt(value) && value >= 0
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Why `event` is not an event of the contract, or nothing when it is one. */
function eventProblem(event) {
  if (!isObject(event)) return 'not an object'
  const keys = Object.keys(event)
  if (keys[0] !== 'event' || keys[1] !== 'launch') return '`event` and `launch` do not come first'
  if (typeof event.launch !== 'string') return 'no launch'
  const only = (...names) =>
    keys.every((key) => ['event', 'launch', ...names].includes(key))
      ? undefined
      : `unknown fields: ${keys.join(', ')}`
  switch (event.event) {
    case 'hello':
      return isInt(event.contract) &&
        typeof event.cli === 'string' &&
        isInt(event.pid) &&
        isObject(event.budget) &&
        Object.keys(event.budget).length === 2 &&
        isInt(event.budget.bindMs) &&
        isInt(event.budget.quietMs)
        ? only('contract', 'cli', 'pid', 'budget')
        : 'hello: contract, cli, pid, budget { bindMs, quietMs }'
    case 'listening':
      return isInt(event.port) &&
        event.url === `http://127.0.0.1:${event.port}` &&
        isInt(event.server)
        ? only('url', 'port', 'server')
        : 'listening: url, port, server'
    case 'progress':
      return PHASES.has(event.phase) &&
        (event.done === undefined || isCount(event.done)) &&
        (event.total === undefined || isCount(event.total)) &&
        (event.done === undefined || event.total === undefined || event.done <= event.total) &&
        (event.remainingMs === undefined ||
          (isCount(event.remainingMs) && event.phase === 'index' && event.done !== undefined))
        ? only('phase', 'done', 'total', 'remainingMs')
        : 'progress: phase, done, total, remainingMs'
    case 'ready':
      return isInt(event.contract) &&
        isInt(event.port) &&
        event.url === `http://127.0.0.1:${event.port}` &&
        isInt(event.pid) &&
        isInt(event.server) &&
        (event.mode === 'prod' || event.mode === 'dev') &&
        (event.workspace === null || typeof event.workspace === 'string') &&
        isInt(event.failed) &&
        (event.bootstrap === undefined || SECRET.test(event.bootstrap))
        ? only(
            'contract',
            'url',
            'port',
            'pid',
            'server',
            'mode',
            'workspace',
            'failed',
            'bootstrap',
          )
        : 'ready: contract, url, port, pid, server, mode, workspace, failed, bootstrap'
    case 'committed':
    case 'rendered':
      return only()
    case 'workspace':
      return typeof event.workspace === 'string' && event.workspace.length > 0
        ? only('workspace')
        : 'workspace: workspace'
    case 'error':
      return typeof event.code === 'string' &&
        typeof event.message === 'string' &&
        isInt(event.exit)
        ? only('code', 'message', 'exit')
        : 'error: code, message, exit'
    default:
      return `unknown event ${JSON.stringify(event.event)}`
  }
}

/**
 * One launch of `command studio <args>`: its events as they come, each checked against the
 * contract; its stderr; its end. `token` is written as the first line on stdin, which is then
 * held open until `endStdin` or the launch's end.
 */
function launch(command, options) {
  const { token, generation, home, cwd, args = ['--embedded'], endStdin = false } = options
  const marker = randomBytes(8).toString('hex')
  const env = { ...process.env, ASTRALE_HOME: home, ASTRALE_TELEMETRY: '0', [MARKER]: marker }
  delete env[LAUNCH_ENV]
  // the agents are left to the PATH: nothing is downloaded into a home of its own
  env.DOMAIN_STUDIO_CLAUDE_BIN ??= 'claude'
  env.DOMAIN_STUDIO_CODEX_BIN ??= 'codex'
  if (generation !== undefined) env[LAUNCH_ENV] = generation
  const [file, ...prefix] = command
  // an app launches `astrale studio --embedded`, which still runs the local Studio; the rest of
  // the local Studio's contract is `astrale studio legacy`
  const studio = args.includes('--embedded') ? ['studio'] : ['studio', 'legacy']
  const child = spawn(file, [...prefix, ...studio, ...args], {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  child.stdin.on('error', () => {})
  if (token !== undefined) child.stdin.write(`${token}\n`)
  if (endStdin) child.stdin.end()
  const events = []
  const malformed = []
  const waiting = new Set()
  let stdout = ''
  let pending = ''
  let stderr = ''
  const wake = () => {
    for (const look of Array.from(waiting)) look()
  }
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
        malformed.push({ problem: 'not JSON', line: line.slice(0, 200) })
        continue
      }
      if (Buffer.byteLength(line) > EVENT_MAX_BYTES)
        malformed.push({ problem: `over ${EVENT_MAX_BYTES} bytes`, line: line.slice(0, 200) })
      const problem = eventProblem(event)
      if (problem) malformed.push({ problem, line: line.slice(0, 200) })
      events.push(event)
      wake()
    }
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
  let status
  let exitedAt
  const exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => {
      status = code ?? signal
      exitedAt = Date.now()
      wake()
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
    marker,
    events,
    malformed,
    next,
    exited,
    stdout: () => stdout,
    stderr: () => stderr,
    exitedAt: () => exitedAt,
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
function ask(port, path, { method = 'GET', headers = {}, stream = false, body } = {}) {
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
    req.end(body ?? (method === 'POST' ? '' : undefined))
  })
}

const jsonOf = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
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
    await sleep(50)
  }
  return true
}

/** The command line and environment `pid` was started with, as an inspector sees them. */
function inspect(pid) {
  if (process.platform === 'linux') {
    const read = (what) => {
      try {
        return readFileSync(`/proc/${pid}/${what}`, 'utf8').replaceAll('\0', ' ')
      } catch {
        return ''
      }
    }
    return `${read('cmdline')}\n${read('environ')}`
  }
  return spawnSync('ps', ['-E', '-ww', '-o', 'command=', '-p', String(pid)], {
    encoding: 'utf8',
  }).stdout
}

/** The processes that carry `marker` in their environment. */
function marked(marker) {
  const tag = `${MARKER}=${marker}`
  if (process.platform === 'linux')
    return readdirSync('/proc')
      .filter((entry) => /^\d+$/.test(entry))
      .filter((pid) => {
        try {
          return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(tag)
        } catch {
          return false
        }
      })
      .map(Number)
  return spawnSync('ps', ['-E', '-ax', '-ww', '-o', 'pid=,command='], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter((line) => line.includes(tag))
    .map((line) => Number(line.trim().split(/\s+/)[0]))
}

/** Within `ms`, no process of the launch marked `marker` is left: those left, else []. */
async function nothingLeftWithin(marker, ms) {
  const deadline = Date.now() + ms
  let left = marked(marker)
  while (left.length > 0 && Date.now() < deadline) {
    await sleep(100)
    left = marked(marker)
  }
  return left
}

/**
 * The pid written to `file` within `ms`, while `child` runs; undefined if none is. A file seen
 * between its creation and its write holds no pid yet: it is read again.
 */
async function pidWritten(file, ms, child) {
  const deadline = Date.now() + ms
  for (;;) {
    const pid = existsSync(file) ? Number(readFileSync(file, 'utf8').trim()) : 0
    if (Number.isInteger(pid) && pid > 0) return pid
    if (Date.now() >= deadline || child.exitCode !== null) return undefined
    await sleep(25)
  }
}

/**
 * A Project in `root` whose one Domain's Schema never finishes loading: the process that reads
 * it writes its pid to the file answered, then blocks. Work the server holds, never ready. Its
 * SDK is a stand-in that holds nothing but what the Project calls.
 */
function barrierProject(root) {
  return projectIn(root, true)
}

/** A Project in `root` of one Domain, whose Schema loads at once: one to open, and read. */
function quickProject(root) {
  projectIn(root, false)
  return root
}

/** A Project of one Domain, on a stand-in SDK; its Schema blocks its reader when `held`. */
function projectIn(root, held) {
  const extracting = join(root, 'extracting')
  const files = {
    'astrale.config.ts': `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`,
    'domain.ts': `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from './schema/index.js'
export default defineDomain({ schema, runtime: {} })
`,
    'schema/index.ts': held
      ? `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(extracting)}, String(process.pid))
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600_000)
export const schema = {}
`
      : 'export const schema = {}\n',
    'node_modules/@astrale-os/sdk/package.json': JSON.stringify({
      name: '@astrale-os/sdk',
      type: 'module',
      exports: {
        './project': './project.js',
        './domain': './domain.js',
        './schema': './schema.js',
      },
    }),
    'node_modules/@astrale-os/sdk/schema.js': 'export {}\n',
    'node_modules/@astrale-os/sdk/project.js': 'export const defineProject = (input) => input\n',
    'node_modules/@astrale-os/sdk/domain.js': 'export const defineDomain = (input) => input\n',
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  return extracting
}

/**
 * Check the contract against `command`. Answers every check, held or not; `log` hears each, in
 * order, as its launch is decided.
 */
export async function conform(given, { timeoutMs = 120_000, log = () => {} } = {}) {
  // each launch runs in a folder of its own: a path to the command is read from here
  const command = given.map((part) =>
    part.includes('/') && existsSync(part) ? resolve(part) : part,
  )
  /** every secret seen, kept out of every diagnostic */
  const secrets = new Set()
  const redact = (value) => {
    let text = JSON.stringify(value ?? null)
    for (const secret of secrets) text = text.split(secret).join('<secret>')
    // a bootstrap or session nobody was told of yet, as in a malformed line
    text = text.replace(/[A-Za-z0-9_-]{43}/g, '<secret?>')
    return JSON.parse(text)
  }
  const temporary = []
  const scratch = () => {
    const path = mkdtempSync(join(tmpdir(), 'astrale-studio-conformance-'))
    temporary.push(path)
    return path
  }
  const token = () => {
    const value = randomBytes(32).toString('base64url')
    secrets.add(value)
    return value
  }
  const generation = () => `conformance-${randomBytes(6).toString('hex')}`
  const started = []
  const start = (options) => {
    // a folder of its own, which holds no Project: the launch opens one only when named
    const studio = launch(command, { home: scratch(), cwd: scratch(), ...options })
    started.push(studio)
    return studio
  }

  /** A group of checks, decided by one launch, logged in order once it is. */
  const group = () => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push({ name, ok: Boolean(ok), ...(ok || detail === undefined ? {} : { detail }) })
      return Boolean(ok)
    }
    return { checks, check }
  }

  /** 1. A launch driven as an app drives it, from hello to the end of its stdin. */
  async function driven() {
    const { checks, check } = group()
    const secret = token()
    const launchId = generation()
    const studio = start({ token: secret, generation: launchId })
    const hello = await studio.next('hello', timeoutMs)
    check('hello is the first event', studio.events[0]?.event === 'hello', studio.events[0])
    check(`hello keeps contract ${CONTRACT}`, hello?.contract === CONTRACT, hello)
    check('hello names the process the app started', hello?.pid === studio.child.pid, hello)
    check(
      'hello gives the launch budget an app allows at least',
      hello?.budget?.bindMs === BUDGET.bindMs && hello?.budget?.quietMs === BUDGET.quietMs,
      hello?.budget,
    )

    const ready = await studio.next('ready', timeoutMs)
    if (ready?.bootstrap) secrets.add(ready.bootstrap)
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
      { listening, ready },
    )
    check(
      'ready says the contract, origin, processes and the one-use bootstrap',
      ready.contract === CONTRACT &&
        ready.pid === studio.child.pid &&
        ready.mode === 'prod' &&
        ready.workspace === null &&
        SECRET.test(ready.bootstrap ?? ''),
      ready,
    )
    const { port } = ready

    // finding 1: the token is in no process's command line or environment
    for (const [who, pid] of [
      ['the CLI', studio.child.pid],
      ['the server', ready.server],
    ]) {
      const seen = inspect(pid)
      if (
        check(
          `the inspector reads ${who}'s environment`,
          seen.includes(studio.marker),
          `${MARKER} not found for ${pid}`,
        )
      )
        check(
          `the token is in neither the command line nor the environment of ${who}`,
          !seen.includes(secret),
        )
    }

    // finding 5: the server proves itself to a fresh challenge, before any credential goes to it
    const challenge = randomBytes(24).toString('base64url')
    const proof = await ask(port, '/api/launch/proof', {
      headers: { [CHALLENGE_HEADER]: challenge },
    })
    const proved = jsonOf(proof.body) ?? {}
    check(
      'the proof route answers a challenge with this launch, uncached, without a credential',
      proof.status === 200 &&
        proof.headers['cache-control'] === 'no-store' &&
        proved.contract === CONTRACT &&
        proved.launch === launchId &&
        proved.pid === ready.server &&
        proved.port === port &&
        proved.indexed === true &&
        proved.auth === 'token' &&
        SECRET.test(proved.proof ?? ''),
      { status: proof.status, proved },
    )
    const other = jsonOf(
      (
        await ask(port, '/api/launch/proof', {
          headers: { [CHALLENGE_HEADER]: randomBytes(24).toString('base64url') },
        })
      ).body,
    )
    check('another challenge, another proof', other?.proof && other.proof !== proved.proof)
    const unchallenged = await ask(port, '/api/launch/proof')
    check(
      'the proof route refuses no challenge (400)',
      unchallenged.status === 400,
      unchallenged.status,
    )
    const posted = await ask(port, '/api/launch/proof', {
      method: 'POST',
      headers: { [CHALLENGE_HEADER]: challenge },
    })
    check('the proof route answers GET alone (405)', posted.status === 405, posted.status)

    const bearer = { authorization: `Bearer ${secret}` }
    const none = await ask(port, '/api/launch')
    check('the API refuses a request without credentials (401)', none.status === 401, none.status)
    const wrong = await ask(port, '/api/launch', { headers: { authorization: 'Bearer not-it' } })
    check('the API refuses another token (401)', wrong.status === 401, wrong.status)
    const own = await ask(port, '/api/launch', { headers: bearer })
    const state = jsonOf(own.body) ?? {}
    check(
      'the API answers the token with this launch, no index and no work under way',
      own.status === 200 &&
        state.contract === CONTRACT &&
        state.launch === launchId &&
        state.pid === ready.server &&
        state.auth === 'token' &&
        state.project === null &&
        state.index === null &&
        Array.isArray(state.work) &&
        state.work.length === 0,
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

    // finding 12: a bootstrap is spent by a GET of the entry document alone
    const presented = { [BOOTSTRAP_HEADER]: ready.bootstrap }
    const elsewhere = [
      await ask(port, '/index.html', { headers: presented }),
      await ask(port, '/', { headers: { ...presented, 'sec-fetch-dest': 'empty' } }),
      await ask(port, '/', { headers: { ...presented, 'sec-fetch-dest': 'iframe' } }),
      await ask(port, '/', { method: 'POST', headers: presented }),
    ]
    check(
      'a bootstrap on another path, a fetch, a frame or a POST hands no session',
      elsewhere.every((answer) => !SESSION_META.test(answer.body)),
      elsewhere.map((answer) => answer.status),
    )
    const page = await ask(port, '/', { headers: { ...presented, accept: 'text/html' } })
    const session = SESSION_META.exec(page.body)?.[1]
    if (session) secrets.add(session)
    check(
      'the bootstrap still loads the entry document, once, uncached, with its session',
      page.status === 200 && page.headers['cache-control'] === 'no-store' && session !== undefined,
      { status: page.status, cache: page.headers['cache-control'] },
    )
    const replayed = await ask(port, '/', { headers: presented })
    check('a replayed bootstrap is refused (401)', replayed.status === 401, replayed.status)
    check('a replayed bootstrap hands no session', !SESSION_META.test(replayed.body))
    const bare = await ask(port, '/')
    check(
      'the page without a bootstrap holds no session',
      bare.status === 200 && !SESSION_META.test(bare.body),
      bare.status,
    )
    const policies = [page, replayed, bare].map((shell) => ({
      policy: shell.headers['content-security-policy'] ?? '',
      nosniff: shell.headers['x-content-type-options'],
    }))
    check(
      'every load of the page runs under its content security policy',
      policies.every(
        ({ policy, nosniff }) =>
          nosniff === 'nosniff' &&
          /(?:^|; )frame-ancestors 'none'(?:;|$)/u.test(policy) &&
          /(?:^|; )connect-src 'self'(?:;|$)/u.test(policy) &&
          /(?:^|; )script-src 'self'(?: 'sha256-[A-Za-z0-9+/=]+')*(?:;|$)/u.test(policy),
      ),
      policies,
    )
    const frames = policies.map(({ policy }) =>
      policy
        .split('; ')
        .find((directive) => directive.startsWith('frame-src '))
        ?.slice('frame-src '.length),
    )
    check(
      'the page frames the View previews’ origins and nothing else of the loopback',
      frames.every((sources) => sources === VIEW_ORIGINS.join(' ')),
      frames,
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
    const minted = jsonOf(mint.body) ?? {}
    if (minted.bootstrap) secrets.add(minted.bootstrap)
    check(
      'the token mints another bootstrap',
      mint.status === 200 && SECRET.test(minted.bootstrap ?? ''),
      mint.status,
    )

    // finding 2: the reveal waits on the commit, which a hidden window still makes
    const anonymous = await ask(port, '/api/launch/committed', { method: 'POST' })
    check('committed refuses no session (401)', anonymous.status === 401, anonymous.status)
    const commit = await ask(port, '/api/launch/committed', { method: 'POST', headers: held })
    const committed = commit.status === 204 ? await studio.next('committed', 5_000) : undefined
    check(
      'the page’s first screen, committed, is heard as committed',
      committed !== undefined,
      commit.status,
    )
    const drawn = await ask(port, '/api/launch/rendered', { method: 'POST', headers: held })
    const rendered = drawn.status === 204 ? await studio.next('rendered', 5_000) : undefined
    check('the page’s first paint is heard as rendered', rendered !== undefined, drawn.status)

    // the close disposition: the app's alone; granted at once with nothing under way, and then
    // nothing new starts until the app takes it back
    const json = { ...bearer, 'content-type': 'application/json' }
    const pageClose = await ask(port, CLOSE_ROUTE, { method: 'POST', headers: held })
    check('a page cannot ask for the close (401)', pageClose.status === 401, pageClose.status)
    const readClose = await ask(port, CLOSE_ROUTE, { headers: bearer })
    check(
      'the close answers POST and DELETE alone (405)',
      readClose.status === 405,
      readClose.status,
    )
    const badClose = await ask(port, CLOSE_ROUTE, {
      method: 'POST',
      headers: json,
      body: '{"interrupt":"yes"}',
    })
    check(
      'a close with a body it does not hold is refused (400)',
      badClose.status === 400,
      badClose.status,
    )
    const close = await ask(port, CLOSE_ROUTE, { method: 'POST', headers: bearer })
    const closing = jsonOf(close.body) ?? {}
    check(
      'with nothing under way, the close is granted at once',
      close.status === 200 &&
        close.headers['cache-control'] === 'no-store' &&
        closing.closing === true &&
        Array.isArray(closing.work) &&
        closing.work.length === 0 &&
        Object.keys(closing).length === 2,
      { status: close.status, closing },
    )
    const project = quickProject(realpathSync(scratch()))
    const openAt = (path) =>
      ask(port, '/api/project/open', {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ path }),
      })
    const heldOff = jsonOf((await openAt(project)).body) ?? {}
    check(
      'a granted close holds another Project off',
      heldOff.ok === false && /closing/.test(String(heldOff.error)),
      heldOff,
    )
    const back = await ask(port, CLOSE_ROUTE, { method: 'DELETE', headers: bearer })
    check('the app takes its close back (204)', back.status === 204, back.status)
    const opened = jsonOf((await openAt(project)).body) ?? {}
    check('taken back, the Project opens', opened.ok === true && opened.root === project, opened)
    const changed = opened.ok ? await studio.next('workspace', 10_000) : undefined
    check(
      'the Project opened through the API is heard as workspace, after ready',
      changed?.workspace === project &&
        studio.events.indexOf(changed) >
          studio.events.findIndex((event) => event.event === 'ready'),
      changed,
    )
    const now = jsonOf((await ask(port, '/api/launch', { headers: bearer })).body) ?? {}
    check('the launch names the Project now open', now.project === project, now.project)

    // finding 8: every line is an event of the contract
    check(
      'every event is one JSON line within 4096 bytes, of the contract’s shape',
      studio.malformed.length === 0,
      studio.malformed,
    )
    check(
      'every event names this launch',
      studio.events.every((event) => event.launch === launchId),
      studio.events.map((event) => event.launch),
    )
    check('no error event', !studio.events.some((event) => event.event === 'error'))

    const asked = Date.now()
    studio.child.stdin.end()
    const status = await studio.exitWithin(15_000)
    check('closing stdin stops the Studio, 0', status === EXIT.stopped, status)
    check(
      `within the stop deadline (${STOP_MS} ms)`,
      studio.exitedAt() !== undefined && studio.exitedAt() - asked <= STOP_MS,
      studio.exitedAt() === undefined ? 'never' : studio.exitedAt() - asked,
    )
    check('the server ends with it', await goneWithin(ready.server, 10_000), ready.server)
    const after = await ask(port, '/api/launch', { headers: bearer })
    check('the port is closed', after.status === 0, after.status)
    check(
      'nothing of the launch is left',
      (await nothingLeftWithin(studio.marker, 10_000)).length === 0,
    )
    check(
      'no secret on stderr',
      [...secrets].every((value) => !studio.stderr().includes(value)),
    )
    check(
      'neither the token nor the session on stdout',
      [secret, session].filter(Boolean).every((value) => !studio.stdout().includes(value)),
    )
    return checks
  }

  /** 2. A CLI killed outright once ready. */
  async function killedOnceReady() {
    const { checks, check } = group()
    const studio = start({ token: token(), generation: generation() })
    const ready = await studio.next('ready', timeoutMs)
    if (ready?.bootstrap) secrets.add(ready.bootstrap)
    if (!check('a launch to kill is ready', ready, studio.stderr().slice(-2_000))) return checks
    studio.child.kill('SIGKILL')
    check('a CLI killed outright leaves no server behind', await goneWithin(ready.server, 10_000))
    check(
      'nor anything of its launch',
      (await nothingLeftWithin(studio.marker, 10_000)).length === 0,
    )
    return checks
  }

  /**
   * 3. A launch on the barrier Project, stopped by `stop` once the server holds the work that
   * keeps it from ready (finding 3, 4, 7).
   */
  async function beforeReady(name, stop) {
    const { checks, check } = group()
    const project = scratch()
    const extracting = barrierProject(project)
    const studio = start({
      token: token(),
      generation: generation(),
      args: ['--embedded', project],
    })
    const listening = await studio.next('listening', timeoutMs)
    const work = await pidWritten(extracting, timeoutMs, studio.child)
    if (
      !check(
        `${name}: the server holds work, and is not ready`,
        listening &&
          work !== undefined &&
          work !== listening.server &&
          work !== studio.child.pid &&
          !studio.events.some((event) => event.event === 'ready'),
        { listening, work, events: studio.events.map((event) => event.event) },
      )
    )
      return checks
    const asked = Date.now()
    const expected = stop(studio, listening)
    const status = await studio.exitWithin(expected === undefined ? 10_000 : STOP_MS + 5_000)
    if (expected !== undefined) {
      const error = studio.events.find((event) => event.event === 'error')
      check(
        `${name}: exits ${expected}${expected === EXIT.failed ? ' with one error' : ', never a failure'}`,
        status === expected &&
          (expected === EXIT.failed ? error?.exit === EXIT.failed : error === undefined),
        { status, events: studio.events },
      )
      check(
        `${name}: within the stop deadline (${STOP_MS} ms)`,
        studio.exitedAt() !== undefined && studio.exitedAt() - asked <= STOP_MS,
        studio.exitedAt() === undefined ? 'never' : studio.exitedAt() - asked,
      )
    }
    check(
      `${name}: the server is gone`,
      await goneWithin(listening.server, 10_000),
      listening.server,
    )
    check(`${name}: the work it held is gone`, await goneWithin(work, 10_000), work)
    const left = await nothingLeftWithin(studio.marker, 10_000)
    check(`${name}: nothing of the launch is left`, left.length === 0, left)
    check(
      `${name}: every event of the contract's shape`,
      studio.malformed.length === 0,
      studio.malformed,
    )
    return checks
  }

  /** 4. The refusals: hello, one coded error that echoes no secret, the status named. */
  async function refusal(name, options, code, exit) {
    const { checks, check } = group()
    const studio = start({ generation: generation(), ...options })
    const status = await studio.exitWithin(timeoutMs)
    const [hello, error, ...rest] = studio.events.filter((event) => event.event !== 'progress')
    check(
      `${name}: hello, then ${code}, and exit ${exit}`,
      hello?.event === 'hello' &&
        hello.contract === CONTRACT &&
        error?.event === 'error' &&
        error.code === code &&
        error.exit === exit &&
        rest.length === 0 &&
        status === exit,
      { status, events: studio.events },
    )
    const said = `${studio.stdout()}${studio.stderr()}`
    check(
      `${name}: no token echoed`,
      options.token === undefined || options.token.length < 8 || !said.includes(options.token),
    )
    return checks
  }

  /** 5. Finding 10: a terminal's `--json` keeps its descriptor, and no event. */
  async function terminal() {
    const { checks, check } = group()
    const studio = start({ args: ['--json'] })
    const deadline = Date.now() + timeoutMs
    while (!studio.stdout().trimEnd().endsWith('}') && studio.child.exitCode === null) {
      if (Date.now() > deadline) break
      await sleep(50)
    }
    const descriptor = jsonOf(studio.stdout()) ?? {}
    check(
      'studio --json prints one descriptor: url, port, mode, workspace',
      isInt(descriptor.port) &&
        descriptor.url === `http://localhost:${descriptor.port}` &&
        descriptor.mode === 'prod' &&
        descriptor.workspace === null &&
        !studio.stdout().includes('"event"'),
      studio.stdout().slice(0, 400),
    )
    if (isInt(descriptor.port)) {
      const state = jsonOf((await ask(descriptor.port, '/api/launch')).body)
      check('studio --json answers without a token', state?.auth === 'none', state)
    }
    studio.child.kill('SIGTERM')
    check(
      'studio --json stops on SIGTERM, 143',
      (await studio.exitWithin(15_000)) === EXIT.terminated,
    )
    check('nothing of it is left', (await nothingLeftWithin(studio.marker, 10_000)).length === 0)
    return checks
  }

  try {
    // each launch on its own, all at once; their checks told in this order
    const runs = [
      driven(),
      killedOnceReady(),
      beforeReady('a CLI killed before ready', (studio) => {
        studio.child.kill('SIGKILL')
        return undefined
      }),
      beforeReady('a server killed outright', (_, listening) => {
        process.kill(listening.server, 'SIGKILL')
        return EXIT.failed
      }),
      beforeReady('SIGTERM before ready', (studio) => {
        studio.child.kill('SIGTERM')
        return EXIT.terminated
      }),
      beforeReady('stdin closed before ready', (studio) => {
        studio.child.stdin.end()
        return EXIT.stopped
      }),
      refusal('no token line', { endStdin: true }, 'STUDIO_TOKEN_MISSING', EXIT.tokenMissing),
      refusal('a short token', { token: 'short' }, 'STUDIO_TOKEN_MISSING', EXIT.tokenMissing),
      refusal(
        'an argument the command line refuses',
        { token: token(), args: ['--embedded', '--port'] },
        'INVALID_FLAG',
        EXIT.usage,
      ),
      terminal(),
    ]
    const checks = []
    for (const run of runs)
      for (const result of await run) {
        const told =
          result.detail === undefined ? result : { ...result, detail: redact(result.detail) }
        checks.push(told)
        log(told)
      }
    return checks
  } finally {
    for (const studio of started) if (studio.child.exitCode === null) studio.child.kill('SIGKILL')
    for (const path of temporary) rmSync(path, { recursive: true, force: true })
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
  const held = checks.filter((result) => result.ok).length
  if (json) process.stdout.write(`${JSON.stringify({ contract: CONTRACT, ok, checks })}\n`)
  else
    process.stdout.write(
      `\n${ok ? 'conforms' : 'does not conform'} to contract ${CONTRACT}: ${held}/${checks.length}\n`,
    )
  return ok ? 0 : 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = await main(process.argv.slice(2))
