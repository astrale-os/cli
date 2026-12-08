/**
 * The Studio server's start-up and shutdown: what it reads at launch, how it binds, who it
 * answers, what it watches to know when to stop, and how it stops.
 *
 * Start-up: the Project named at launch, or none; the port bound before any Domain is indexed (any
 * free one under `--embedded`, `--port 0`) and reported with each Domain indexed on the private
 * channel to `astrale studio` (report.ts); the guard and the launch token's gate (session.ts)
 * before every route. Shutdown, whatever asks for it (SIGINT, SIGTERM, the app or the CLI gone):
 * the watchers stop, the View sessions this Studio opened are handed back, the port closes, every
 * child the Studio holds is put down by its process group (process.ts), then the process exits
 * with the status the contract names (shared/contracts/launch.ts).
 *
 * The parent link, the report channel and the exit are ports, so tests launch a Studio in process
 * and fake them.
 */
import { createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import type { StudioHost } from '../../host'

import {
  launchProofText,
  STUDIO_CHALLENGE_PATTERN,
  STUDIO_CONTRACT,
  STUDIO_EXIT,
  STUDIO_LAUNCH_ENV,
  STUDIO_LAUNCH_PATTERN,
  STUDIO_STOP_MS,
  type LaunchProof,
  type LaunchState,
} from '../../shared/contracts/launch'
import { setBridgePort } from '../agent/bridge/grant'
import { probeInstalledHarnesses } from '../agent/harness/registry'
import { studioAudience, type Audience } from '../api/guard'
import { broadcast, observe } from '../api/sse'
import { staticFiles } from '../api/static'
import { allDomains } from '../domain/registry'
import { stopEngine } from '../engine'
import { hostProblem, installStudioHost } from '../host'
import { admitChildren, captureProcess, stopChildren, watchGroups } from '../process'
import { studioFetch } from '../serve'
import { releaseOpenedViews } from '../views/session'
import { rememberFolder } from '../workspace/folders'
import { watchDependencies } from '../workspace/install'
import { indexDomains, indexProgress, watchRoot, workUnderWay } from '../workspace/open'
import { stopKeeping } from '../workspace/repositories/keeper'
import { initWorkspaceRoot, projectRoot, stoppers } from '../workspace/root'
import { initStudioRuntime } from '../workspace/runtime'
import { resolveTarget } from '../workspace/scan'
import { publishSwitchOf } from '../workspace/versions/context'
import { launchChannel, type LaunchChannel } from './channel'
import { askClose, takeBackClose } from './closing'
import { pageReports } from './pages'
import { parentLinkOf, type ParentLink, type ParentWatch } from './parent'
import { channelReport, noReport, type LaunchReport } from './report'
import { sessionGate, type SessionGate } from './session'

/** What a Studio is launched with. */
interface LaunchOptions {
  /** the Project folder, Domain folder or `astrale.config.ts` to open; null opens none */
  readonly target: string | null
  /** 0 binds any free port */
  readonly port: number
  readonly host: string
  /** the built client */
  readonly dist: string
  /** the Vite dev server the page is proxied to, under `--dev` */
  readonly vite?: string
  /** the launch token, handed on the channel; none leaves the Studio to the guard alone */
  readonly token?: string
  /** the key this server proves itself with to the CLI (`SESSION_ROUTES.proof`), handed with the token */
  readonly proofKey?: string
  /** answer the bound origin alone, under a token: a Studio an app shows */
  readonly embedded: boolean
  /** the launch generation the app or the CLI named */
  readonly launch: string | null
  /** open the page in the system's browser once bound */
  readonly open: boolean
  /** the processes whose end stops this one */
  readonly parent: ParentWatch
}

/** What a Studio needs from the process it runs in. Tests fake them. */
interface LaunchPorts {
  readonly parent: ParentLink
  /** the private channel to `astrale studio` */
  readonly report: LaunchReport
  readonly exit: (code: number) => void
  /** the agent probes, started once the port is bound */
  readonly probeHarnesses?: () => void
  /** hand back the View sessions this Studio opened, on the way out */
  readonly releaseViews?: () => Promise<void>
}

export interface RunningStudio {
  readonly port: number
  /** `http://127.0.0.1:<port>` */
  readonly url: string
  readonly launch: () => LaunchState
  /** stop as the contract says: watchers, port, children, then `exit(code)` */
  stop(code: number, why?: string): Promise<void>
}

/** A launch that cannot go on: the status to exit with, and why. */
export class LaunchFailure extends Error {
  constructor(
    readonly exit: number,
    message: string,
  ) {
    super(message)
    this.name = 'LaunchFailure'
  }
}

/**
 * How long the View sessions get to be handed back: alongside the children's SIGTERM grace and the
 * wait for SIGKILL to land, within the server's share of the stop (`STUDIO_STOP_MS`).
 */
const VIEW_RELEASE_BUDGET_MS = STUDIO_STOP_MS.serverMs - 1_000

/** How long the CLI's grant may take to arrive on the channel, once the server runs. */
const GRANT_WAIT_MS = 10_000

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])

/**
 * The launch the server's arguments and environment describe. Nothing secret is among them: under
 * `--embedded` the token comes on the channel (channel.ts), read once the launch is known.
 *
 *   [path | --no-project] [--port n] [--open | --no-open]
 *   [--report fd] [--parent stdin] [--embedded]
 *
 * `--report fd` is the private channel to `astrale studio`: its grant and its end in, reports out.
 * `--parent stdin` watches the app's pipe on stdin too. Without a path, the current directory is
 * the Project, as when the server is run by hand; `astrale studio` always names one, or none.
 */
export function launchOptionsOf(argv: readonly string[], env: NodeJS.ProcessEnv): LaunchOptions {
  let target: string | null = ''
  let port = 4319
  let open = false
  let stdin = false
  let channel: number | undefined
  let embedded = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--port') port = Number(argv[++i])
    else if (arg === '--open') open = true
    else if (arg === '--no-open') open = false
    else if (arg === '--no-project') target = null
    else if (arg === '--parent') stdin = argv[++i] === 'stdin'
    else if (arg === '--report') channel = Number(argv[++i])
    else if (arg === '--embedded') embedded = true
    else if (!arg.startsWith('--')) target = arg
  }
  const launch = env[STUDIO_LAUNCH_ENV]
  if (launch !== undefined && !STUDIO_LAUNCH_PATTERN.test(launch))
    throw new LaunchFailure(STUDIO_EXIT.usage, `${STUDIO_LAUNCH_ENV} is not a launch generation.`)
  if (channel !== undefined && !(Number.isInteger(channel) && channel > 2))
    throw new LaunchFailure(STUDIO_EXIT.usage, '--report names a descriptor above 2.')
  if (embedded && channel === undefined)
    throw new LaunchFailure(STUDIO_EXIT.usage, '--embedded reads its token on --report <fd>.')
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new LaunchFailure(STUDIO_EXIT.usage, `--port ${port} is not a port.`)
  const dev = env.DOMAIN_STUDIO_DEV === '1'
  if (embedded && dev)
    throw new LaunchFailure(STUDIO_EXIT.usage, '--embedded serves the built Studio, never --dev.')
  return {
    target: target === '' ? process.cwd() : target,
    port,
    host: env.DOMAIN_STUDIO_HOST || '127.0.0.1',
    dist: env.DOMAIN_STUDIO_DIST || join(import.meta.dir, '..', '..', 'client', 'dist'),
    ...(dev ? { vite: env.VITE_URL || 'http://localhost:5173' } : {}),
    embedded,
    launch: launch ?? null,
    open,
    parent: { stdin, ...(channel !== undefined ? { channel } : {}) },
  }
}

/** The folder a target names: a config file's directory, else the folder itself. */
const folderOf = (target: string): string =>
  target.endsWith('astrale.config.ts') ? dirname(resolve(target)) : resolve(target)

/** Launch a Studio: bound, guarded and watching its parent when this answers. */
export function startStudio(options: LaunchOptions, ports: LaunchPorts): RunningStudio {
  // whatever a Studio of this process stopped before, this one starts children, and tells the CLI
  // each group it holds
  admitChildren()
  // a close an earlier Studio of this process was granted holds nothing off here
  takeBackClose()
  watchGroups((change) => ports.report.send({ group: change }))
  const timings = process.env.DOMAIN_STUDIO_TIMINGS === '1'
  const discoveryStarted = performance.now()
  const domains = options.target === null ? [] : resolveTarget(options.target)
  if (options.target !== null && domains.length === 0)
    throw new LaunchFailure(
      STUDIO_EXIT.badFolder,
      `No Astrale domains found at ${options.target}\n` +
        '    (looking for: astrale.config.ts + a Domain definition whose schema binding resolves to authored source)',
    )
  const root = options.target === null ? null : folderOf(options.target)
  if (root !== null) {
    // where `create new` scaffolds and the create endpoint reads
    initWorkspaceRoot(root)
    rememberFolder(root)
    console.log(`\n  Domain Studio — ${domains.length} domain(s)`)
    if (timings)
      console.log(
        `    timing workspace discovery=${Math.round((performance.now() - discoveryStarted) * 10) / 10}ms`,
      )
  } else {
    console.log('\n  Domain Studio — no Project open')
  }
  const publishSwitch = publishSwitchOf(process.env.ASTRALE_STUDIO_PUBLISH)
  if ('publishing' in publishSwitch && !publishSwitch.publishing)
    console.log('    Publish is off (ASTRALE_STUDIO_PUBLISH=off)')

  let indexed = false
  // Who may drive the server is known once its port is: both are set right after binding,
  // before the first request can be handled.
  let audience: Audience
  let gate: SessionGate
  const launch = (): LaunchState => ({
    contract: STUDIO_CONTRACT,
    launch: options.launch,
    pid: process.pid,
    project: projectRoot(),
    indexed,
    index: indexProgress(),
    auth: gate.guarded ? 'token' : 'none',
    work: workUnderWay(),
  })
  /** The proof that this is the server the CLI started, for its challenge: none for another. */
  const proof = (challenge: string): LaunchProof | undefined => {
    if (options.proofKey === undefined || !STUDIO_CHALLENGE_PATTERN.test(challenge))
      return undefined
    // the claims it signs, and nothing else the launch says
    const { contract, launch: id, pid, indexed, auth } = launch()
    const claims = { contract, launch: id, pid, port, indexed, auth }
    return {
      ...claims,
      proof: createHmac('sha256', options.proofKey)
        .update(launchProofText(claims, challenge))
        .digest('base64url'),
    }
  }

  let server: ReturnType<typeof Bun.serve>
  try {
    server = Bun.serve({
      port: options.port,
      hostname: options.host,
      // SSE + long agent turns hold connections open; Bun's 10s default would drop
      // them (and the live UI). 255s is Bun's max; the SSE hub also sends keepalives.
      idleTimeout: 255,
      fetch: studioFetch({
        audience: () => audience,
        session: () => gate,
        launch,
        ...(options.proofKey !== undefined ? { proof } : {}),
        close: {
          ask: (interrupt) => askClose(workUnderWay(), interrupt),
          takeBack: takeBackClose,
        },
        committed: () => ports.report.send({ committed: true }),
        rendered: () => ports.report.send({ rendered: true }),
        pages: pageReports((shown) => ports.report.send({ shown })),
        domains: () => allDomains().map((d) => d.id),
        notify: broadcast,
        ...(options.vite ? { vite: options.vite } : {}),
        serveStatic: staticFiles(options.dist),
      }),
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'EADDRINUSE')
      throw new LaunchFailure(STUDIO_EXIT.portBusy, `Port ${options.port} is busy.`)
    throw error
  }
  const port = server.port ?? options.port
  audience = studioAudience({
    port,
    boundHost: options.host,
    only: options.embedded,
    ...(options.vite ? { devOrigin: options.vite } : {}),
  })
  gate = sessionGate({ token: options.token })
  setBridgePort(port)
  initStudioRuntime(options.target === null ? null : resolve(options.target), port)

  const url = `http://127.0.0.1:${port}`
  ports.report.send({ bound: { port, pid: process.pid } })
  // every Project opened from now on, whoever asked (the page, or the app), is the app's to know:
  // the CLI says it as `workspace` (opening refuses a folder no report could name)
  const unobserve = observe((event) => {
    if (event.type === 'folder') ports.report.send({ workspace: { root: event.root } })
  })
  console.log(
    `\n  ▸ ${options.embedded ? url : `http://localhost:${port}`}${options.vite ? '  (dev proxy → Vite)' : ''}\n`,
  )
  if (!LOOPBACK.has(options.host))
    console.warn(
      `  ⚠ SECURITY: bound to ${options.host} (not loopback). The Submit-to-agent trigger is the\n` +
        `    only thing standing between the network and an agent that edits code + runs shell\n` +
        `    with its configured access. Anyone who can reach this port as ${options.host} can trigger it.\n` +
        `    Unset DOMAIN_STUDIO_HOST to bind 127.0.0.1.\n`,
    )
  if (options.open) void captureProcess(['open', `http://localhost:${port}`], { timeoutMs: 10_000 })

  let stopping: Promise<void> | undefined
  let unwatch = () => {}
  let unwatchDependencies = () => {}
  // One deadline for the whole stop (`STUDIO_STOP_MS`): nothing new is admitted first, no request
  // and no child; then the View sessions are handed back while the children are put down.
  const stop = (code: number, why?: string): Promise<void> => {
    stopping ??= (async () => {
      if (why) console.log(`\n  Domain Studio stops: ${why}`)
      unobserve()
      unwatch()
      unwatchDependencies()
      // no git starts any more; one under way is put down with the other children
      void stopKeeping()
      for (const stopWatching of stoppers.values()) stopWatching()
      // no Domain is analysed any more; the engine's workers go down with the other children
      stopEngine()
      void server.stop(true)
      let budget: ReturnType<typeof setTimeout> | undefined
      await Promise.all([
        Promise.race([
          (ports.releaseViews ?? (() => Promise.resolve()))().catch(() => {}),
          new Promise((resolve) => (budget = setTimeout(resolve, VIEW_RELEASE_BUDGET_MS))),
        ]),
        stopChildren(STUDIO_STOP_MS.childGraceMs),
      ])
      clearTimeout(budget)
      ports.exit(code)
    })()
    return stopping
  }
  unwatch = ports.parent.watch((why) => void stop(STUDIO_EXIT.stopped, why))

  // The port is open; everything below fills in behind it. The agent probes go first: they and
  // the extraction both start processes, and the probes are what "Connecting…" waits on.
  ports.probeHarnesses?.()
  void (async () => {
    const indexingStarted = performance.now()
    if (root !== null) console.log(`  indexing ${domains.length} domain(s)\n`)
    // Indexing a domain bundles its schema in a subprocess — seconds each — so the server
    // listens first and indexes behind it, announcing each domain as it lands.
    const { failed } = await indexDomains(domains, undefined, (indexing) =>
      ports.report.send({ indexing }),
    )
    // The watcher starts only once the initial set is live; an opening of another folder
    // meanwhile has started its own.
    if (stopping) return
    if (root !== null && projectRoot() === root) watchRoot(root)
    // an install made in a terminal, or a branch switch, reads the Domains it touched again
    unwatchDependencies = watchDependencies()
    if (root !== null)
      console.log(
        `\n  ✓ workspace indexed — every canvas opens from cache now` +
          `${failed > 0 ? ` (${failed} failed, see above)` : ''}` +
          `${timings ? ` — ${Math.round(performance.now() - indexingStarted)}ms` : ''}\n`,
      )
    // Flip readiness only after the progress block and its completion message have
    // been written, so the supervising CLI never interleaves its success inside them.
    indexed = true
    // the page's first bootstrap goes to the CLI here, never over HTTP
    ports.report.send({
      indexed: { failed, ...(gate.guarded ? { bootstrap: gate.bootstrap().bootstrap } : {}) },
    })
  })()

  return { port, url, launch, stop }
}

/**
 * The server process, in the CLI that hands it `host`: launch from its arguments and environment,
 * and under `--embedded` the grant on its channel; stop on SIGINT, SIGTERM or the parent's end, and
 * exit with the contract's status when the launch cannot go on.
 *
 *   astrale __studio-server [path | --no-project] [--port n] [--open] [--parent stdin]
 *
 * `path` may be an astrale.config.ts, a domain dir, or a workspace to scan; without one, the
 * current directory.
 */
export async function runStudioServer(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  host: StudioHost,
): Promise<void> {
  // before anything else: a host of another version, or a Publish switch that is neither on nor
  // off, starts nothing
  const problem = hostProblem(host)
  if (problem) {
    console.error(`\n  ✗ ${problem}\n`)
    process.exit(STUDIO_EXIT.failed)
  }
  installStudioHost(host)
  const publishSwitch = publishSwitchOf(env.ASTRALE_STUDIO_PUBLISH)
  if ('problem' in publishSwitch) {
    console.error(`\n  ✗ ${publishSwitch.problem}\n`)
    process.exit(STUDIO_EXIT.failed)
  }
  let studio: RunningStudio
  try {
    let options = launchOptionsOf(argv, env)
    const fd = options.parent.channel
    const channel: LaunchChannel | undefined =
      fd === undefined ? undefined : launchChannel(createReadStream('', { fd, autoClose: false }))
    if (options.embedded) {
      const grant = await channel!.grant(GRANT_WAIT_MS).catch((error: Error) => {
        throw new LaunchFailure(STUDIO_EXIT.tokenMissing, `No launch token: ${error.message}.`)
      })
      options = { ...options, token: grant.token, proofKey: grant.proofKey }
    }
    studio = startStudio(options, {
      parent: parentLinkOf(options.parent, channel?.link),
      report: fd === undefined ? noReport : channelReport(fd),
      exit: (code) => process.exit(code),
      probeHarnesses: () => void probeInstalledHarnesses(),
      releaseViews: releaseOpenedViews,
    })
  } catch (error) {
    if (!(error instanceof LaunchFailure)) throw error
    console.error(`\n  ✗ ${error.message}\n`)
    process.exit(error.exit)
  }
  process.once('SIGINT', () => void studio.stop(STUDIO_EXIT.interrupted))
  process.once('SIGTERM', () => void studio.stop(STUDIO_EXIT.terminated))
}
