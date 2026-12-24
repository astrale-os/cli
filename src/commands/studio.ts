import type { ChildProcess, StdioOptions } from 'node:child_process'

import { extractionDigest } from '@astrale-os/studio/extraction'
import {
  putDownGroups,
  STUDIO_CLI_DESCRIPTOR_ENV,
  STUDIO_CONTRACT,
  STUDIO_EXIT,
  STUDIO_LAUNCH_BUDGET,
  STUDIO_LAUNCH_ENV,
  STUDIO_STOP_MS,
  type ServerReport,
} from '@astrale-os/studio/launch'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { CommandDefinition } from '../program/index'

import { AstraleError } from '../errors'
import { materializeEmbeddedAssets } from '../lib/embedded-assets'
import { findFreePort, portFree } from '../lib/port'
import { openUrl, run, spawnHandle } from '../lib/proc'
import { selfInvocation } from '../lib/self-invocation'
import { fatal, log } from '../lib/terminal/log'
import { output, RAW_OUTPUT_OPTIONS } from '../lib/terminal/output'
import { devServerPath } from '../studio-host/dev-server'
import { startInBackground } from './studio-background'
import { stopCommand, statusCommand } from './studio-control'
import { type DomainDependencies, prepareDependencies } from './studio-dependencies'
import {
  checkServer,
  embeddedParentLink,
  grantLine,
  hello,
  holdsProject,
  launchEvents,
  launchGenerationOf,
  newProofKey,
  planStudioLaunch,
  proveServer,
  readLaunchToken,
  readReports,
  reportOrder,
  SERVER_CHANNEL_FD,
  serverArgs,
  serverRefusal,
  stdinIsPipe,
  stopLatch,
  studioExitOf,
  type LaunchEvents,
  type StopLatch,
  type StudioLaunchOpts,
  type StudioLaunchPlan,
} from './studio-launch'
import { INDEXING_STALLED, recordStudio, type StudioRecordHandle } from './studio-running'

export type StudioOpts = StudioLaunchOpts & {
  port?: string
  open?: boolean // `--open` → true. Default (undefined) prints the URL without launching a browser.
  dev?: boolean
  harness?: string
  install?: boolean
  /** the Studio a `--background` command started: it runs on, detached, its output in a file */
  detached?: boolean
  /**
   * Which page the server serves: `cloud`, the cloud Studio's interface on the folder (`astrale
   * studio`), or `legacy`, the local Studio's (`astrale studio legacy`, and every app's launch).
   */
  ui?: StudioUi
}

export type StudioUi = 'cloud' | 'legacy'

// Uncommon, safe bands in the IANA Registered range (well below the OS
// ephemeral range), away from the popular dev ports (3000/5173/8080/…).
// Concurrent studios in different workspaces ladder up: 4319, 4320, 4321…
const STUDIO_PORT_BASE = 4319
const VITE_PORT_BASE = 5273
const PORT_SPAN = 20

/**
 * Describe this exact CLI invocation for the Studio server. A source/published
 * script needs its entrypoint after node/bun; a Bun-compiled executable is
 * self-contained and therefore has no prefix argument.
 */
export function encodeStudioCliDescriptor(
  executable = process.execPath,
  entry = process.argv[1],
): string {
  const args =
    entry && entry !== executable && !entry.startsWith('/$bunfs') && existsSync(entry)
      ? [realpathSync(entry)]
      : []
  // what this program extracts a Schema with: a new build of the same keeps every cached bundle
  return JSON.stringify({ version: 1, executable, args, extraction: extractionDigest() })
}

/**
 * The Studio checkout `--dev` runs: the `@astrale-os/studio` this CLI installs, once a checkout
 * of astrale-os/studio is linked in its place (`pnpm studio:link <checkout>` here, or
 * `pnpm cli:fetch` in a Studio checkout). The server this CLI hosts imports that package, so
 * Vite serves the client of the same checkout. `ASTRALE_STUDIO_DIR` overrides the checkout Vite
 * serves; the server still imports the package linked here.
 */
function resolveStudioDir(): string {
  const candidates: string[] = []
  if (process.env.ASTRALE_STUDIO_DIR) candidates.push(process.env.ASTRALE_STUDIO_DIR)
  try {
    candidates.push(
      dirname(realpathSync(fileURLToPath(import.meta.resolve('@astrale-os/studio/package.json')))),
    )
  } catch {
    /* not installed: the error below says what to link */
  }
  for (const c of candidates) {
    if (existsSync(join(c, 'server', 'launch', 'studio.ts'))) return resolve(c)
  }
  throw new AstraleError(
    'STUDIO_START_FAILED',
    `Domain Studio not found (looked in: ${candidates.join(', ') || '<none>'}). ` +
      `Link a Studio checkout with \`pnpm studio:link <checkout>\`, or set ASTRALE_STUDIO_DIR to one.`,
  )
}

/** Dev iff the resolved studio dir is a source checkout, not the published package. */
function isDevSource(studioDir: string): boolean {
  return (
    existsSync(join(studioDir, 'vite.config.ts')) && existsSync(join(studioDir, 'client', 'src'))
  )
}

/**
 * Resolve the Vite launcher bin. We spawn it DIRECTLY (not via `bun x vite`):
 * the pnpm `.bin/vite` shim stays inside our detached process group, so a group
 * kill reaps it cleanly — `bun x` forks Vite as a grandchild that escapes and
 * orphans. Checks the package's own node_modules first, then the hoisted root.
 */
function resolveViteBin(studioDir: string): string | null {
  for (const c of [
    join(studioDir, 'node_modules', '.bin', 'vite'),
    join(studioDir, '..', '..', 'node_modules', '.bin', 'vite'),
  ]) {
    if (existsSync(c)) return c
  }
  return null
}

/** The studio server is a Bun server (Bun.serve/import.meta.dir); fail early with a hint if Bun is absent rather than surfacing a raw child ENOENT. */
async function ensureBun(): Promise<void> {
  try {
    if ((await run('bun', ['--version'])).code === 0) return
  } catch {
    /* ENOENT — handled below */
  }
  throw new AstraleError(
    'STUDIO_START_FAILED',
    'Domain Studio requires Bun on PATH. Install it from https://bun.sh, then re-run `astrale studio legacy`.',
  )
}

/**
 * Poll a URL until it answers successfully (as `accept` asks), the deadline passes, or `abort`
 * fires. Aborting must also clear the pending retry timer: a live timer keeps
 * the event loop — and therefore the whole CLI — alive long after we stopped
 * caring about the answer.
 */
export async function waitForHttp(
  url: string,
  timeoutMs = 20_000,
  abort?: AbortSignal,
  headers: Record<string, string> = {},
  accept: (response: Response) => boolean | Promise<boolean> = (response) => response.ok,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline && abort?.aborted !== true) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(1000) })
      if (await accept(response)) return true
    } catch {
      // Connection failures are retried on the same cadence as non-ready HTTP
      // responses below.
    }
    await delay(150, abort)
  }
  return false
}

/** Sleep, but drop the timer the moment `abort` fires so it holds nothing open. */
function delay(ms: number, abort?: AbortSignal): Promise<void> {
  if (abort?.aborted === true) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      abort?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    abort?.addEventListener('abort', done, { once: true })
  })
}

/**
 * How a dev Vite proves it is the one this launch started (Studio's `vite.config.ts`): it answers
 * `VITE_LAUNCH_PATH` with the value it was handed in `VITE_LAUNCH_ENV`. Another Studio's Vite may
 * hold the port this launch picked, and it answers too.
 */
export const VITE_LAUNCH_ENV = 'STUDIO_VITE_LAUNCH'
export const VITE_LAUNCH_PATH = '/__studio-launch'
/** How many ports a dev launch tries for its Vite before it gives up. */
const VITE_ATTEMPTS = 3

/**
 * Start this launch's Vite and wait until it answers as itself, however long it takes while it
 * runs: a slow start under load is not a failure. A Vite that exits first (the port it was handed
 * taken meanwhile, `--strictPort`) is put down and started again on the next free port, up to
 * `VITE_ATTEMPTS`. Stopped while it starts, the Vite is put down. The Vite returned is running
 * and has answered; nothing watches it yet.
 *
 * `proves: false` is a Studio checkout (`ASTRALE_STUDIO_DIR`) whose Vite config predates the
 * proof: any answer on its port is taken for it, as before.
 */
export async function startOwnVite(options: {
  pickPort: () => Promise<number>
  start: (port: number, launch: string) => ChildProcess
  stop: AbortSignal
  attempts?: number
  proves?: boolean
}): Promise<{ child: ChildProcess; port: number } | 'stopped' | 'failed'> {
  const proves = options.proves ?? true
  for (let attempt = 0; attempt < (options.attempts ?? VITE_ATTEMPTS); attempt++) {
    if (options.stop.aborted) return 'stopped'
    const port = await options.pickPort()
    const launch = randomUUID()
    const child = options.start(port, launch)
    const exited = new Promise<'exited'>((resolve) => {
      child.once('exit', () => resolve('exited'))
      child.once('error', () => resolve('exited'))
    })
    const done = new AbortController()
    const outcome = await Promise.race([
      waitForHttp(
        `http://127.0.0.1:${port}${proves ? VITE_LAUNCH_PATH : '/'}`,
        Number.POSITIVE_INFINITY,
        AbortSignal.any([options.stop, done.signal]),
        {},
        async (response) => response.ok && (!proves || (await response.text()) === launch),
      ).then((answered) => (answered ? ('answered' as const) : ('stopped' as const))),
      exited,
    ])
    done.abort()
    if (outcome === 'answered' && child.exitCode === null && child.signalCode === null)
      return { child, port }
    if (child.pid !== undefined) await putDownGroups([child.pid], STUDIO_STOP_MS.childGraceMs)
    if (outcome === 'stopped' || options.stop.aborted) return 'stopped'
  }
  return 'failed'
}

type StudioReadiness = 'ready' | 'exited' | 'timeout'

/**
 * Wait for the studio to answer, but stop the moment the server process ends.
 *
 * The server exits on its own when it has nothing to serve — a workspace with no
 * domain, for one: it prints why and returns non-zero. Probing on regardless
 * would hold the terminal for the whole indexing budget waiting on a port nobody
 * is listening to, long after the reason was on screen. The probe is cancelled
 * on the way out so no retry timer outlives this call.
 */
export async function awaitStudioReadiness(
  probe: (abort: AbortSignal) => Promise<boolean>,
  serverDone: Promise<unknown>,
): Promise<StudioReadiness> {
  const stop = new AbortController()
  try {
    return await Promise.race([
      probe(stop.signal).then((up): StudioReadiness => (up ? 'ready' : 'timeout')),
      serverDone.then((): StudioReadiness => 'exited'),
    ])
  } finally {
    stop.abort()
  }
}

/** A `--port` as given: strict decimal, 1-65535 — '4e3', '0x10D7' or padded text are refused. */
function portOf(explicit: string): number {
  const p = /^\d+$/.test(explicit) ? Number(explicit) : NaN
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    throw new AstraleError('INVALID_FLAG', `Invalid --port: ${explicit}`, 'Use a port in 1-65535.')
  }
  return p
}

async function pickPort(
  explicit: string | undefined,
  base: number,
  label: string,
): Promise<number> {
  if (explicit !== undefined) {
    const p = portOf(explicit)
    // Explicit intent must NOT be silently relocated — probe once, error if busy.
    if (!(await portFree(p))) {
      throw new AstraleError(
        'STUDIO_PORT_BUSY',
        `Port ${p} is busy (another studio?).`,
        'Pick a free --port, or omit it to auto-select.',
      )
    }
    return p
  }
  const p = await findFreePort(base, PORT_SPAN)
  if (p === null) {
    throw new AstraleError(
      'STUDIO_PORT_BUSY',
      `No free ${label} port in ${base}-${base + PORT_SPAN - 1}.`,
      'Pass a free --port.',
    )
  }
  return p
}

/**
 * The Domains' dependencies, checked (and installed, when asked) before the Studio opens. A check
 * that cannot run is said and skipped: the Studio still shows each Domain's state.
 */
async function checkDependencies(
  target: string,
  project: string,
  opts: StudioOpts,
  machine: boolean,
): Promise<DomainDependencies[] | undefined> {
  try {
    return await prepareDependencies(target, project, { install: opts.install === true, machine })
  } catch (error) {
    if (!machine) {
      log.warn(
        `Could not check the Domains' dependencies: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    return undefined
  }
}

/** Wait for `work`, or for the stop asked meanwhile: undefined then, whatever `work` does after. */
function unlessStopped<T>(work: Promise<T>, stop: StopLatch): Promise<T | undefined> {
  if (stop.signal.aborted) return Promise.resolve(undefined)
  return Promise.race([
    work,
    new Promise<undefined>((resolve) =>
      stop.signal.addEventListener('abort', () => resolve(undefined), { once: true }),
    ),
  ])
}

/**
 * Readiness as the server reports it on its channel: the bind within `bindMs` of the start, then
 * each Domain indexed within `quietMs` of the one before, until the last. A report that indexes no
 * further (an estimate lapsing) moves no deadline. A deadline passed, or the wait aborted, is not
 * ready.
 */
export function channelReadiness(options: { bindMs: number; quietMs: number }): {
  heard: (report: ServerReport) => void
  probe: (abort: AbortSignal) => Promise<boolean>
} {
  let settle: (ready: boolean) => void = () => {}
  const settled = new Promise<boolean>((resolve) => (settle = resolve))
  let timer = setTimeout(() => settle(false), options.bindMs)
  let done = -1
  const end = (ready: boolean) => {
    clearTimeout(timer)
    settle(ready)
  }
  return {
    heard(report) {
      if ('indexed' in report) return end(true)
      if ('indexing' in report) {
        if (report.indexing.done <= done) return
        done = report.indexing.done
      }
      if ('bound' in report || 'indexing' in report) {
        clearTimeout(timer)
        timer = setTimeout(() => settle(false), options.quietMs)
      }
    },
    probe(abort) {
      abort.addEventListener('abort', () => end(false), { once: true })
      return settled
    },
  }
}

/**
 * Launch the Studio a plan describes and stay attached until it ends. Under machine output
 * (`--embedded`, `--json`, a non-TTY), stdout carries one thing alone: under `--embedded` this
 * launch's events (`events`), else the descriptor once ready; every other line, the server's and
 * Vite's included, goes to stderr. `stop` is why the launch stops, when one is asked: whatever it
 * waits on gives up, and nothing is started past it.
 */
async function launchStudio(
  plan: StudioLaunchPlan,
  opts: StudioOpts,
  events: LaunchEvents | undefined,
  stop: StopLatch,
  record: StudioRecordHandle,
): Promise<void> {
  const { machine, target } = plan
  /** A progress line: stderr under machine output, else the terminal's dim line. */
  const note = (line: string) => (machine ? process.stderr.write(`${line}\n`) : log.dim(line))

  if (target !== null && !existsSync(target)) {
    throw new AstraleError('FILE_NOT_FOUND', `Path not found: ${target}`)
  }
  // Keep a config-file target exact in server arguments and the descriptor;
  // the OS working directory must be its containing directory instead.
  const workspaceDirectory =
    target === null ? process.cwd() : statSync(target).isFile() ? dirname(target) : target

  const cliDescriptor = encodeStudioCliDescriptor()
  // A terminal is offered the install of what is missing, and `--json` reads each Domain's state
  // in its descriptor; an app reads them from the Studio (`/api/project/domains`).
  const dependencies =
    target !== null && !plan.embedded
      ? await checkDependencies(target, workspaceDirectory, opts, machine)
      : undefined

  // Default to PROD — serve the prebuilt client. It always renders, is what a
  // published/global install runs, and avoids dev's heavy source-module graph.
  // --dev opts into the live-edit loop, which needs a Studio SOURCE checkout
  // (astrale-os/studio) linked in, with Vite installed.
  const dev = opts.dev === true
  const studioDir = dev ? resolveStudioDir() : ''
  let viteBin: string | null = null
  if (dev) {
    await ensureBun()
    if (process.env.ASTRALE_STUDIO_DIR && studioDir === resolve(process.env.ASTRALE_STUDIO_DIR)) {
      note(`  using ASTRALE_STUDIO_DIR=${studioDir}`)
    }
    if (!isDevSource(studioDir)) {
      throw new AstraleError(
        'STUDIO_START_FAILED',
        `--dev needs a Studio source checkout, and ${studioDir} is the published package: link a checkout of astrale-os/studio with \`pnpm studio:link <checkout>\`. The standalone executable runs prod only.`,
      )
    }
    viteBin = resolveViteBin(studioDir)
    if (!viteBin)
      throw new AstraleError(
        'STUDIO_START_FAILED',
        `Vite is not installed — run \`pnpm install\` in the Studio checkout (${studioDir}).`,
      )
  }

  // An embedded server binds its own port, any free one unless one is named, and reports it: a
  // port checked here and released would be anyone's by the time the server binds it.
  const askedPort = plan.embedded
    ? opts.port === undefined
      ? 0
      : portOf(opts.port)
    : await pickPort(opts.port, STUDIO_PORT_BASE, 'studio')
  if (!plan.embedded && opts.port === undefined && askedPort !== STUDIO_PORT_BASE) {
    note(`  port ${STUDIO_PORT_BASE} busy (another studio?) — using ${askedPort}`)
  }
  if (askedPort !== 0) record.port(askedPort)

  // Supervise the child processes. Each runs in its OWN process group
  // (detached) so one group signal tears down the whole tree — Vite, the
  // watched server, and their grandchildren (extractor / MCP islands). We
  // track liveness (so we never group-signal an exited child — PID-reuse
  // safe), escalate SIGTERM→SIGKILL on a timeout (an unresponsive child — long
  // SSE / in-flight agent turn — can't wedge the CLI), and a second Ctrl-C
  // force-kills immediately. Handlers attach synchronously at spawn, so a
  // fast-failing child is never missed and a dead child downs the rest.
  const children: ChildProcess[] = []
  const alive = new Set<ChildProcess>()
  let shuttingDown = false
  let failed = false
  let killTimer: ReturnType<typeof setTimeout> | undefined
  const signalGroup = (c: ChildProcess, sig: NodeJS.Signals) => {
    if (c.pid === undefined || !alive.has(c)) return
    try {
      process.kill(-c.pid, sig) // negative pid → the process group (POSIX)
    } catch {
      try {
        c.kill(sig)
      } catch {
        /* gone, or win32 group semantics unsupported */
      }
    }
  }
  const killAll = () => {
    if (shuttingDown) {
      for (const c of children) signalGroup(c, 'SIGKILL') // second signal → escalate now
      return
    }
    shuttingDown = true
    for (const c of children) signalGroup(c, 'SIGTERM')
    killTimer = setTimeout(() => {
      for (const c of children) signalGroup(c, 'SIGKILL')
    }, STUDIO_STOP_MS.supervisorMs)
  }
  const supervise = (c: ChildProcess, role: string): ChildProcess => {
    children.push(c)
    alive.add(c)
    c.once('error', (err) => {
      failed = true
      log.error(`studio ${role} failed: ${err instanceof Error ? err.message : String(err)}`)
      killAll()
    })
    c.once('exit', () => {
      alive.delete(c)
      if (alive.size === 0 && killTimer) clearTimeout(killTimer)
      if (!shuttingDown) {
        failed = true // a child died on its own → tear the rest down
        killAll()
      }
    })
    return c
  }
  // a stop asked (Ctrl-C, SIGTERM, the app gone) puts down what runs; a second forces it
  stop.each(killAll)
  // An embedded Studio ends with the app that started it, however that app ends.
  const unwatchParent = plan.embedded
    ? embeddedParentLink(plan.stdinPiped).watch((why) => {
        note(`  Domain Studio stops: ${why}`)
        stop.ask(STUDIO_EXIT.stopped)
      })
    : () => {}
  /** Nothing starts once a stop is asked: the launch ends with the status it asked for. */
  const stoppedBeforeStart = () => {
    if (stop.status === undefined) return false
    unwatchParent()
    process.exitCode = stop.status
    return true
  }
  // No secret is in the server's environment: under --embedded the token and the proof key go
  // on the channel, the first line written there.
  const serverEnv = {
    ...process.env,
    DOMAIN_STUDIO_HOST: '127.0.0.1',
    [STUDIO_CLI_DESCRIPTOR_ENV]: cliDescriptor,
    [STUDIO_LAUNCH_ENV]: plan.launch,
    ...(opts.harness ? { DOMAIN_STUDIO_HARNESS: opts.harness } : {}),
    // the cloud Studio's page, which the Studio builds beside its own (client/dist/cloud)
    ...(opts.ui === 'cloud' ? { DOMAIN_STUDIO_UI: 'cloud' } : { DOMAIN_STUDIO_UI: 'legacy' }),
  }
  const proofKey = plan.token === undefined ? undefined : newProofKey()
  // stdin: the app's pipe under --embedded, which the server watches too; fd 3: the private
  // channel, the server's reports out and this process's end in. Under machine output the
  // server's stdout joins stderr.
  const serverStdio: StdioOptions = [
    plan.stdinPiped ? 'inherit' : 'ignore',
    machine ? 2 : 'inherit',
    'inherit',
    'pipe',
  ]

  let serverChild: ChildProcess
  if (dev && viteBin) {
    const bin = viteBin
    const started = Date.now()
    const slow = setInterval(
      () => note(`  Vite is still starting (${Math.round((Date.now() - started) / 1000)}s)…`),
      20_000,
    )
    const vite = await startOwnVite({
      pickPort: () => pickPort(undefined, VITE_PORT_BASE, 'vite'),
      // Bind Vite to IPv4 loopback explicitly — its default `localhost` binds
      // ONLY ::1 here, which the 127.0.0.1 server-side proxy and our probe
      // can't reach. --strictPort: the server must know Vite's exact port.
      start: (port, launch) =>
        spawnHandle(bin, ['--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
          cwd: studioDir,
          detached: true,
          // STUDIO_VITE_PORT → vite.config points the HMR WebSocket at Vite
          // directly (the page is served via the studio proxy on another port).
          env: {
            ...process.env,
            STUDIO_VITE_PORT: String(port),
            [VITE_LAUNCH_ENV]: launch,
            // Vite serves the cloud Studio's files over the local ones' (the Studio's vite.config)
            ...(opts.ui === 'cloud' ? { STUDIO_CLOUD: '1' } : {}),
          },
          stdio: ['ignore', machine ? 2 : 'inherit', 'inherit'],
        }),
      stop: stop.signal,
      proves: readFileSync(join(studioDir, 'vite.config.ts'), 'utf8').includes(VITE_LAUNCH_ENV),
    }).finally(() => clearInterval(slow))
    // a stop asked as it answered: it is put down here, since nothing supervises it yet
    if (stop.signal.aborted && typeof vite === 'object' && vite.child.pid !== undefined)
      await putDownGroups([vite.child.pid], STUDIO_STOP_MS.childGraceMs)
    if (stoppedBeforeStart() || vite === 'stopped') return
    if (vite === 'failed')
      throw new AstraleError(
        'STUDIO_START_FAILED',
        'Vite dev server did not start — run `pnpm install` at the workspace root, or run without --dev.',
      )
    supervise(vite.child, 'vite')
    const vitePort = vite.port
    serverChild = supervise(
      // this CLI, from source, hands its server the host
      spawnHandle('bun', ['--watch', devServerPath(), ...serverArgs(plan, askedPort)], {
        cwd: studioDir,
        detached: true,
        env: { ...serverEnv, DOMAIN_STUDIO_DEV: '1', VITE_URL: `http://127.0.0.1:${vitePort}` },
        stdio: serverStdio,
      }),
      'server',
    )
  } else {
    events?.emit({ event: 'progress', phase: 'assets' })
    const dist = await unlessStopped(materializeEmbeddedAssets('studio'), stop)
    // a stop during the copy: the launch ends with the status the stop asked for
    if (stoppedBeforeStart() || dist === undefined) return
    if (opts.ui === 'cloud' && !existsSync(join(dist, 'cloud', 'index.html')))
      throw new AstraleError(
        'STUDIO_START_FAILED',
        "This CLI's Studio does not ship the cloud Studio's page for a folder yet.",
        'Open the folder in the local Studio: astrale studio legacy, or update the CLI: astrale update',
      )
    const invocation = selfInvocation([
      '__studio-server',
      ...serverArgs(plan, askedPort),
      '--no-open',
    ])
    serverChild = supervise(
      spawnHandle(invocation.file, invocation.args, {
        cwd: workspaceDirectory,
        detached: true,
        env: { ...serverEnv, DOMAIN_STUDIO_DIST: dist },
        stdio: serverStdio,
      }),
      'server',
    )
  }
  events?.emit({ event: 'progress', phase: 'server' })

  const channel = serverChild.stdio[SERVER_CHANNEL_FD] as unknown as NodeJS.ReadWriteStream
  // Under --embedded the grant goes first on the channel: the app's token and the key the server
  // proves itself with. A server already gone breaks the pipe: its exit says the rest.
  if (plan.token !== undefined && proofKey !== undefined) {
    channel.on('error', () => {})
    channel.write(grantLine(plan.token, proofKey))
  }

  // Resolve once, when the studio server ends: its exit, or a start that never happened. Attached
  // synchronously right after spawn — never lost to a race with a fast exit.
  // NOTE: in dev the server runs under `bun --watch`, which survives an
  // uncaught crash to hot-restart on the next edit (the intended edit loop), so
  // the CLI stays attached until you Ctrl-C — which always tears it down.
  const serverExit = new Promise<number>((res) => {
    serverChild.once('exit', (code, signal) =>
      res(code ?? (signal === 'SIGKILL' ? 137 : STUDIO_EXIT.terminated)),
    )
    serverChild.once('error', () => {
      if (serverChild.pid === undefined) res(STUDIO_EXIT.failed)
    })
  })
  // The process groups the server holds, as it reports them. A server that ends holding some (a
  // SIGKILL, a crash) leaves them to this process: the server is not over until they are down.
  const groups = new Set<number>()
  const channelEnded = new Promise<void>((res) => {
    channel.once('end', res)
    channel.once('close', res)
  })
  const serverDone = serverExit.then(async (code) => {
    // the reports written before the exit are read first: a group let go is not put down
    await Promise.race([channelEnded, new Promise((res) => setTimeout(res, 300))])
    if (groups.size > 0) {
      note(`  putting down ${groups.size} process group(s) the server left`)
      await putDownGroups([...groups], STUDIO_STOP_MS.childGraceMs)
      groups.clear()
    }
    return code
  })

  // What the server reports on its channel: the bind, each Domain indexed, the end of indexing
  // with the page's bootstrap, the process groups it holds, and once ready each page that showed
  // its first screen and each Project the Studio opened. A report that is not one, or out of
  // order, breaks the launch. The server binds, then indexes each Domain after the one before,
  // within the budget `hello` gave the app.
  const readiness = channelReadiness(STUDIO_LAUNCH_BUDGET)
  const order = reportOrder({
    // under `bun --watch` the server is a process of the watcher's, started over at each edit
    pid: dev ? undefined : serverChild.pid,
    guarded: plan.token !== undefined,
    reloads: dev,
  })
  let bound: { port: number; pid: number } | undefined
  let failedDomains = 0
  let bootstrap: string | undefined
  let readied = false
  /** the index went quiet past the budget, and the Studio stayed up: ready once it ends */
  let stalled = false
  /**
   * pages that showed their first screen, and Projects opened, before `ready` was written: said
   * right after it, in the order heard, so the last `workspace` is the Project open
   */
  const early: Array<
    { event: 'committed' } | { event: 'rendered' } | { event: 'workspace'; workspace: string }
  > = []
  let broken: AstraleError | undefined
  const breakChannel = (why: string) => {
    if (broken) return
    broken = new AstraleError('STUDIO_PROTOCOL', `The Studio server broke its channel: ${why}.`)
    note(`  ✗ ${broken.message}`)
    killAll()
  }
  readReports(
    channel,
    (report) => {
      const wrong = order(report)
      if (wrong !== undefined) return breakChannel(wrong)
      record.heard(report)
      if ('group' in report) {
        if ('held' in report.group) groups.add(report.group.held)
        else groups.delete(report.group.released)
        return
      }
      if ('bound' in report) {
        bound = report.bound
        events?.emit({
          event: 'listening',
          url: `http://127.0.0.1:${bound.port}`,
          port: bound.port,
          server: bound.pid,
        })
      } else if ('indexing' in report)
        events?.emit({ event: 'progress', phase: 'index', ...report.indexing })
      else if ('indexed' in report) {
        failedDomains = report.indexed.failed
        bootstrap = report.indexed.bootstrap
        if (stalled) {
          stalled = false
          record.ready()
        }
      } else if ('committed' in report || 'rendered' in report || 'workspace' in report) {
        const said =
          'workspace' in report
            ? { event: 'workspace' as const, workspace: report.workspace.root }
            : { event: 'committed' in report ? ('committed' as const) : ('rendered' as const) }
        if (readied) events?.emit(said)
        else early.push(said)
      }
      readiness.heard(report)
    },
    breakChannel,
  )

  if (!machine) {
    log.step(
      `Starting Domain Studio${dev ? ' (dev)' : ''} — http://localhost:${askedPort}` +
        `${target === null ? '' : '  (indexing the Project…)'}`,
    )
    if (target === null) log.dim('  No Project here: open one from the Studio.')
  }
  /**
   * The launch ends before it was ready: what runs is put down, and it exits with the stop asked
   * for, if any (a stop is never a failure), else it fails with `error`.
   */
  const endBeforeReady = async (error: AstraleError | undefined): Promise<void> => {
    killAll()
    const code = await serverDone
    unwatchParent()
    if (stop.status !== undefined) {
      process.exitCode = stop.status
      return
    }
    throw (
      broken ??
      error ??
      serverRefusal(code) ??
      new AstraleError(
        'STUDIO_START_FAILED',
        `The Domain Studio server stopped before it was ready (exit ${code}).`,
      )
    )
  }
  // Ready is the index done, heard on the channel. A server that gives up first ends the wait at
  // once instead of holding the terminal for the whole budget.
  const ready = await awaitStudioReadiness(readiness.probe, serverExit)
  if (ready === 'exited' || broken) return endBeforeReady(undefined)
  if (ready === 'timeout' && (plan.embedded || bound === undefined))
    // No ready on a deadline passed: the launch fails, and leaves nothing behind.
    return endBeforeReady(
      new AstraleError(
        'STUDIO_TIMEOUT',
        bound === undefined
          ? 'The Domain Studio server did not bind its port in time.'
          : 'The Domain Studio stopped indexing the Project before it was done.',
      ),
    )
  const port = bound!.port
  const base = `http://127.0.0.1:${port}`
  if (machine) {
    // Before anything says ready, the server proves it is the one started here: under a token by
    // the key it was handed, else by its launch and process.
    try {
      if (proofKey !== undefined)
        await proveServer({
          base,
          launch: plan.launch,
          bound: bound!,
          proofKey,
          signal: stop.signal,
        })
      else await checkServer({ base, launch: plan.launch, server: bound!.pid, signal: stop.signal })
    } catch (error) {
      return endBeforeReady(error instanceof AstraleError ? error : undefined)
    }
    if (broken || stop.status !== undefined) return endBeforeReady(undefined)
  }
  if (ready === 'ready') record.ready()
  else {
    stalled = true
    record.failed(INDEXING_STALLED)
  }
  if (events) {
    try {
      events.emit({
        event: 'ready',
        contract: STUDIO_CONTRACT,
        url: base,
        port,
        pid: process.pid,
        server: bound!.pid,
        mode: dev ? 'dev' : 'prod',
        workspace: target,
        failed: failedDomains,
        ...(bootstrap !== undefined ? { bootstrap } : {}),
      })
    } catch (error) {
      return endBeforeReady(error instanceof AstraleError ? error : undefined)
    }
    readied = true
    for (const said of early.splice(0)) events.emit(said)
  } else if (machine) {
    // `--json` without --embedded: the descriptor it has always printed
    output(
      {
        url: `http://localhost:${port}`,
        ...(plan.link ? { link: `http://localhost:${port}${plan.link}` } : {}),
        port,
        mode: dev ? 'dev' : 'prod',
        workspace: target,
        ...(dependencies
          ? {
              dependencies: dependencies.map(({ domain, root, state }) => ({
                domain,
                root,
                ...state,
              })),
            }
          : {}),
      },
      opts,
    )
  } else {
    const displayUrl = `http://localhost:${port}${plan.link}`
    if (ready === 'ready') log.success(`Domain Studio ready${dev ? ' (dev — live reload)' : ''}`)
    else log.warn('Domain Studio is still indexing — the URL will become ready when it finishes.')
    log.dim(`  ${target ?? 'no Project open'}`)
    log.dim(`  → ${displayUrl}`)
    if (ready === 'ready' && opts.open === true) openUrl(displayUrl)
  }

  // Stay attached until the studio server ends; surface a non-zero code when a
  // child FAILURE (not a stop asked for) drove the teardown.
  const code = await serverDone
  unwatchParent()
  if (stop.status !== undefined) {
    process.exitCode = stop.status
    return
  }
  if (broken) throw broken
  if (failed)
    throw new AstraleError(
      'STUDIO_SERVER_EXITED',
      `The Domain Studio server stopped on its own (exit ${code}).`,
    )
  process.exitCode = code
}

/**
 * @deprecated The local Domain Studio (L-CLI-3). Replaced by `astrale studio`, the instance's
 * cloud Studio (`studio-cloud.ts`). Removal: once the cloud Studio shows a Project's code, its
 * lenses and its agents, and no desktop app in use launches `astrale studio --embedded` without
 * `--ui cloud`.
 */
export const legacyStudioCommand = {
  name: 'legacy',
  description: 'Launch the local Domain Studio GUI for a Project (legacy)',
  arguments: [
    {
      name: 'path',
      description:
        'Project folder, Domain dir, or astrale.config.ts to open (default: current dir)',
      required: false,
    },
  ],
  options: [
    { flags: '--port <n>', description: 'Studio HTTP port (default: first free in 4319-4338)' },
    {
      flags: '--open',
      description: 'Open the studio in your browser (default: just print the URL)',
    },
    {
      flags: '--dev',
      description:
        'Live-edit mode for hacking on the studio itself (Vite HMR + server reload; needs a Studio checkout linked in). Opens slower than the default: Vite compiles the client module by module on first load, and each server reload drops what the Studio held in memory',
    },
    {
      flags: '--harness <name>',
      description: 'Lock the agent harness for this Studio process',
      choices: ['claude', 'codex'],
    },
    {
      flags: '--install',
      description: 'Install Domain dependencies that are missing or out of date, without asking',
    },
    {
      flags: '--background',
      description:
        'Start the Studio detached, wait until it is ready, print its URL and exit; reuse the one already running for the Project',
    },
    {
      flags: '--at <place>',
      description:
        'Link to a place in the Studio: project, <domain>, <domain>/<lens>, or <domain>/<kind>/<name> (kind: class, action, policy, view); the URL printed, and opened with --open, is that link',
    },
    {
      flags: '--embedded',
      description:
        "Run under an app that shows the Studio: the app writes a launch token as the first line on stdin, stdout carries the launch's events alone, and the Studio ends with the app",
    },
    { flags: '--detached', description: 'Run as the Studio --background started', hidden: true },
    ...RAW_OUTPUT_OPTIONS,
  ],
  commands: [statusCommand, stopCommand],
  afterHelpText: `
Legacy:
  This is the local Studio Astrale shipped before the cloud one. \`astrale
  studio\` now opens the instance's cloud Studio; this one stays reachable here
  until the cloud Studio covers what it does.

Behavior:
  Launches the Domain Studio — a local web GUI to author and inspect a domain —
  pointed at <path> (the current directory by default), so you can run it from
  any Project. It opens on the Project: its Domains on a map, what asks for
  action beside it. Without a path, in a folder that holds no Project, it opens
  with none, and a Project is opened from the Studio. The production Studio and
  its Bun 1.4 runtime are embedded in the standalone Astrale executable; no
  separate Bun or Node install is needed.

  Port: binds the first free loopback port in 4319-4338, so a studio (or any
  other server) already answering on localhost simply pushes it to the next port
  (4320, 4321, …). An explicit --port is used as-is, or errors if busy (never
  silently relocated).

  By DEFAULT it serves the prebuilt client (fast, always works — this is what a
  standalone executable runs). --dev is the live-edit loop for hacking on the studio
  ITSELF: a Vite dev server (client HMR) + a watched server (reloads on edits) so
  studio changes reflect instantly; it requires a checkout of astrale-os/studio,
  installed and linked in place of the package (pnpm studio:link <checkout>).

  By default the command just PRINTS the URL — it does not pop a browser (that's
  invasive when you already have a tab open). Pass --open to launch one.

  Dependencies: before opening, each Domain's installed dependencies are
  checked against its pnpm-lock.yaml. On a terminal, Domains whose
  dependencies are missing or out of date are listed with an offer to install
  them (pnpm install --frozen-lockfile, which never changes a lockfile);
  --install installs them without asking. --json and non-TTY runs never ask,
  and report each Domain's state under "dependencies".

  Agent harness: choose Claude Code or Codex in Studio Settings, once for every
  Project on this machine (agentModel in the Studio's settings.json). Pass
  --harness claude|codex to lock this process to one harness. Each harness uses
  its existing local authentication and keeps an independent resumable session.

  The command stays attached and supervises its child processes; Ctrl-C tears
  them all down (a second Ctrl-C force-kills). With --json it prints a
  { url, port, mode, workspace, dependencies } descriptor once the Studio is
  ready; progress text goes to stderr.

  Background: --background starts the Studio detached, waits until it is
  ready, prints its URL on one line and exits 0 (--json: { url, project, pid,
  started }). A Project has one: when a Studio already runs for it, from a
  terminal or another --background, the command prints that one's URL
  (started: false). Beside the desktop app's Studio, which opens in the app
  alone, it starts a browser one. \`astrale studio legacy status\` lists the Studios
  running, one line each; \`astrale studio legacy stop\` stops one. A folder
  named status or stop opens as ./status.

  Links: --at <place> prints (and with --open opens) a link to one place of
  the Studio rather than its home (--json: link, beside url):
    project                      the Project's Domains on a map
    <domain>                     a Domain's Schema; <domain> is its origin,
                                 its folder's name, or its id
    <domain>/<lens>              under a lens: structure, behavior, rules,
                                 views
    <domain>/class/<Class>       a Class (structure)
    <domain>/action/<Class.m>    a Method, or action/<function> (behavior)
    <domain>/policy/<name>       a Policy (rules)
    <domain>/view/<slug>         a View (views)
    <domain>/<lens>/<kind>/<n>   that one, under another lens
  A Studio path (/domain/…) is used as written. What the Project does not
  hold, the Studio says when the page opens.

  Embedded: --embedded is for an app that starts the Studio and shows it (a
  desktop shell). The app writes a launch token of 32-512 printable characters
  and a newline as the first line on the command's stdin, and holds the pipe
  open (never argv, never the environment). The Studio opens no Project unless
  <path> is given, binds any free loopback port and answers that origin alone.
  stdout carries one JSON event per line and nothing else: hello, listening,
  progress, then ready once the Project is indexed and the server proved it is
  this launch's (ready carries a one-use bootstrap for the page), or one
  error; then committed when a page has its first screen (show the window
  then) and rendered once it painted. It ends when the app does: when the pipe
  the app holds on its stdin closes, or the app's process ends. The contract is
  in astrale-os/studio's README.md, "Embedding".

Exit status:
  0    stopped with its app (--embedded)
  1    failed, timed out, or the server stopped on its own; an option the
       command does not take also exits 1, as with every command (2 under
       --embedded)
  2    flags that do not go together, or an argument that is not one
  3    the port asked for is busy, or none of 4319-4338 is free
  4    <path> does not exist or holds no Project
  5    --embedded without a launch token on stdin
  130  stopped by SIGINT (Ctrl-C)
  143  stopped by SIGTERM

Examples:
  $ astrale studio legacy               # start it + print its URL (no browser)
  $ astrale studio legacy --open        # …and open it in a browser
  $ astrale studio legacy ./my-domain
  $ astrale studio legacy --install     # install missing dependencies first
  $ astrale studio legacy --harness codex
  $ astrale studio legacy --port 4400
  $ astrale studio legacy --dev         # live-edit the studio itself (from source)
  $ astrale studio legacy --background  # start it detached; print its URL once ready
  $ astrale studio legacy --background --at crm/class/Customer   # one Class
  $ astrale studio legacy status        # the Studios running, one line each
  $ astrale studio legacy stop          # stop the Studio of the Project here
  $ { printf '%s\\n' "$TOKEN"; cat; } | astrale studio legacy --embedded   # an app
`,
  action: async (pathArg: string | undefined, opts: StudioOpts) =>
    runStudio(pathArg, { ...opts, ui: 'legacy' }),
} satisfies CommandDefinition

/** Launch a Studio on a folder, with the page `opts.ui` names: the local Studio's by default. */
export async function runStudio(pathArg: string | undefined, opts: StudioOpts): Promise<void> {
  {
    if (opts.background === true && opts.embedded !== true)
      return startInBackground(pathArg, opts, { cwd: process.cwd() })
    // Under --embedded stdout is this launch's events from the first line, its failures included:
    // `hello` before anything is tried, an `error` for whatever fails.
    const generation = launchGenerationOf(process.env)
    const embedded = opts.embedded === true
    const events = embedded ? launchEvents(generation.launch) : undefined
    if (events) hello(events)
    // One reason to stop, from the first line on: whatever the launch waits on then gives up.
    const stop = stopLatch()
    process.on('SIGINT', () => stop.ask(STUDIO_EXIT.interrupted))
    process.on('SIGTERM', () => stop.ask(STUDIO_EXIT.terminated))
    try {
      if (generation.refused) throw new AstraleError('INVALID_FLAG', generation.refused)
      const plan = await planStudioLaunch(pathArg, opts, {
        cwd: process.cwd(),
        launch: generation.launch,
        stdinPiped: stdinIsPipe(),
        readToken: () => readLaunchToken(process.stdin, { signal: stop.signal }),
        holdsProject,
      })
      const record = recordStudio({
        owner: plan.embedded ? 'desktop' : opts.detached === true ? 'agent' : 'terminal',
        launch: plan.launch,
        project: plan.target,
        ...(opts.ui ? { ui: opts.ui } : {}),
      })
      await launchStudio(plan, opts, events, stop, record)
      // an app's launch ends here, whatever a stop left pending (an asset copy, a read)
      if (stop.status !== undefined) process.exit(stop.status)
      if (embedded) process.exit(Number(process.exitCode ?? 0))
    } catch (e) {
      // a stop asked for is never a failure: it exits with the status it asked for
      if (stop.status !== undefined) process.exit(stop.status)
      const error =
        e instanceof AstraleError
          ? e
          : new AstraleError('STUDIO_START_FAILED', e instanceof Error ? e.message : String(e))
      const exit = studioExitOf(error)
      if (!events) fatal(error, { ...opts, exitCode: exit })
      process.stderr.write(`  ✗ ${error.code}: ${error.message}\n`)
      events.emit({ event: 'error', code: error.code, message: error.message, exit })
      process.exit(exit)
    }
  }
}
