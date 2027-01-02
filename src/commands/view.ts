import type { ResolvedView } from '@astrale-os/shell'

import { STUDIO_VIEW_PORTS } from '@astrale-os/studio/launch'
import chalk from 'chalk'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, statSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { KernelCommandOpts } from '../connection'
import type { ConnectionTarget } from '../connection/target'
import type { ViewOwnerConfig, ViewServeConfig, ViewSessionRecord } from '../lib/view/session'
import type { CommandDefinition } from '../program/index'

import { withClientSession } from '../connection'
import { validateCredentialSelection } from '../connection/credential'
import { AgentBrowserMissingError, AstraleError, InternalError } from '../errors'
import { notOwnerError } from '../lib/admin/ownership'
import {
  ab,
  AGENT_BROWSER_REPO,
  BROWSER_DIR,
  chromeBlockedBySandbox,
  findAgentBrowser,
} from '../lib/browser/agent-browser'
import { readInstances } from '../lib/instance/bookmarks'
import { findFreePort } from '../lib/port'
import { findOnPath, openUrl, run, spawnHandle } from '../lib/proc'
import { selfInvocation } from '../lib/self-invocation'
import { log, withSpinner } from '../lib/terminal/log'
import { isMachine, output, outputForMachine, type RawOutputOpts } from '../lib/terminal/output'
import { promptSelect } from '../lib/terminal/prompt'
import { ensureViewerAssets } from '../lib/view/assets'
import { admitExternalOpenOrigins } from '../lib/view/external-open-origins'
import {
  type OwnerKernel,
  resolveViewOwnership,
  resolveViewTarget,
  ROOT_IDENTITY,
  withOwnerAccess,
} from '../lib/view/owner'
import { withViewPortAllocationLock } from '../lib/view/port-allocation'
import {
  candidateSlug,
  type DomainViews,
  parseViewSpec,
  pickCandidate,
  resolveDomainViews,
  resolveInstalledDomainView,
  selectedView,
  type ViewCandidate,
  type ViewResolutionContext,
} from '../lib/view/resolve'
import {
  closeSession,
  configPath,
  listSessions,
  logPath,
  openSessionLog,
  saveRecord,
  saveServeConfig,
} from '../lib/view/session'
import { snapshotText, waitForSettledSnapshot } from '../lib/view/snapshot'

/**
 * `astrale view` — open ONE view in a local browser shell, authenticated as
 * the CLI identity (or, with --as-owner, as the instance owner in Admin: root
 * or an impersonated Identity), driveable by agent-browser (default) or a real
 * browser.
 * Design + protocol details: VIEW_CLI_SPEC.md at the workspace root.
 */

export type ViewOpts = KernelCommandOpts &
  RawOutputOpts & {
    view?: string
    list?: boolean
    headed?: boolean
    browser?: boolean
    open?: boolean
    snapshot?: boolean
    screenshot?: string
    sessions?: boolean
    close?: string | boolean
    refresh?: string
    all?: boolean
    allowExternalOrigin?: string[]
    allowIdentity?: string[]
    /** `--as-owner`: open as the instance's owner in Admin; established into `owner`. */
    asOwner?: boolean
    /**
     * Owner mode, once ownership is established: the Admin Instance whose root token the session
     * holds and the Admin session that retrieves it. Studio sets it after its own check.
     */
    owner?: Pick<ViewOwnerConfig, 'instance' | 'admin'>
    /**
     * Internal Studio host override. A Studio session is released when its
     * dialog closes, so its idle budget is only the net for a page that stopped
     * reporting; a terminal session has no host to release it and keeps the
     * short default.
     */
    idleMs?: number
    /** Internal Studio host override; ordinary CLI calls resolve their own executable. */
    serveRuntime?: { file: string; args: string[] }
    /** `full`: the page draws the View alone, without the session bar (`astrale studio`). */
    frame?: 'full'
  }

// the ports the Studio's page frames a preview from (`frame-src`), and an app admits
const VIEW_PORT_BASE = STUDIO_VIEW_PORTS.first
const VIEW_PORT_SPAN = STUDIO_VIEW_PORTS.count
const IDLE_MS = 30 * 60_000
const READY_TIMEOUT_MS = 8000
const STATE_TIMEOUT_MS = 25_000
const POLL_MS = 250
/** Dedicated agent-browser profile for view sessions (no cookies involved). */
const VIEW_PROFILE = `${BROWSER_DIR}/_view`

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function resolveSession(
  spec: string,
  opts: ViewOpts,
): Promise<{ view?: ResolvedView; candidates: ViewCandidate[] }> {
  const parsed = parseViewSpec(spec)
  if (parsed.kind === 'view' && opts.view) {
    throw new AstraleError(
      'INVALID_FLAG',
      'An explicit ViewPath cannot be combined with --view <name>.',
    )
  }
  const resolve = async (context: ViewResolutionContext): Promise<DomainViews> => {
    if (parsed.kind === 'view') {
      const candidate = await resolveInstalledDomainView(context, parsed.path)
      return { domain: String(candidate.target), candidates: [candidate], entrypoint: candidate }
    }
    return resolveDomainViews(context, parsed.origin, { entrypoint: !opts.list && !opts.view })
  }
  // The owner resolves as root: running a View as an Identity never requires that Identity, or the
  // CLI identity, to be allowed to discover it. Everyone else discovers as themselves: on Admin, the
  // default is a Domain's credential, which reads none of the Views its user may open.
  const views =
    opts.owner === undefined
      ? await withClientSession(opts, resolve, { principal: 'caller' })
      : await withOwnerAccess(opts.owner, ownerKernel(await resolveViewTarget(opts)), (access) =>
          resolve(access.context),
        )

  if (opts.list) {
    return { candidates: views.candidates }
  }
  const picked = await chooseCandidate(views, opts.view, opts)
  return {
    view: selectedView(picked),
    candidates: views.candidates,
  }
}

function ownerKernel(target: ConnectionTarget): OwnerKernel {
  return {
    url: target.url,
    issuer: target.kernelIssuer,
    ...(target.caFile === undefined ? {} : { caFile: target.caFile }),
  }
}

/**
 * `--as-owner`, or `--root`: establish that the caller owns, in Admin, the instance this View session
 * reaches. Owner mode replaces the local identity entirely, so it combines with no identity
 * selection; with `--root`, `--as` names the account that asks Admin.
 */
export async function establishViewOwner(
  opts: ViewOpts,
): Promise<Pick<ViewOwnerConfig, 'instance' | 'admin'>> {
  validateCredentialSelection(opts)
  const account = opts.root === true ? undefined : opts.as
  if (account !== undefined || opts.creds !== undefined || opts.allowIdentity?.length) {
    throw new AstraleError(
      'INVALID_OPTION',
      `${opts.root === true ? '--root' : '--as-owner'} runs the View as the instance root or an impersonated Identity; it cannot be combined with ${opts.root === true ? '' : '--as, '}--creds or --allow-identity.`,
    )
  }
  const { ownership, admin } = await resolveViewOwnership(opts)
  if (ownership.status !== 'owned') throw notOwnerError(ownership)
  return Object.freeze({ instance: ownership.instance, admin })
}

async function chooseCandidate(
  views: DomainViews,
  selector: string | undefined,
  opts: ViewOpts,
): Promise<ViewCandidate> {
  const picked = pickCandidate(views, selector)
  if (picked !== 'ambiguous') return picked
  const { candidates, domain } = views
  // promptSelect answers undefined when the terminal cannot be asked, so the
  // ambiguity error below stays the single non-interactive outcome.
  if (!isMachine(opts)) {
    const chosen = await promptSelect(
      `${domain} has ${candidates.length} views and no entrypoint - open which?`,
      candidates.map((c) => ({ name: `${candidateSlug(c)}  ${chalk.dim(c.url)}`, value: c })),
    )
    if (chosen) return chosen
  }
  throw new AstraleError(
    'AMBIGUOUS_VIEW',
    `${domain} publishes ${candidates.length} views and no entrypoint - pick one with --view <name>: ${candidates.map(candidateSlug).join(', ')}`,
  )
}

/**
 * The standalone executable always re-invokes its embedded Bun runtime. Source
 * development prefers Node when available because an orphaned, non-compiled
 * Bun process on macOS can lose access to the user session's TLS services.
 */
interface ServeRuntimeEnvironment {
  readonly entry: string | undefined
  readonly executable: string
  readonly exists: typeof existsSync
  readonly find: typeof findOnPath
}

export async function resolveServeRuntime(
  environment: Partial<ServeRuntimeEnvironment> = {},
): Promise<{ file: string; args: string[] }> {
  const entry = environment.entry ?? process.argv[1]
  const executable = environment.executable ?? process.execPath
  const exists = environment.exists ?? existsSync
  const find = environment.find ?? findOnPath
  if (entry?.startsWith('/$bunfs/')) return { file: executable, args: [] }
  const node = await find('node')
  if (node && entry?.endsWith('.js') && exists(entry)) return { file: node, args: [entry] }
  if (node && entry?.endsWith('.ts')) {
    const dist = join(dirname(entry), '..', 'dist', 'astrale.js')
    await ensureDevDist(entry, dist)
    if (exists(dist)) return { file: node, args: [dist] }
  }
  return selfInvocation([], executable, entry)
}

export function viewServeInvocation(
  runtime: { file: string; args: string[] },
  config: string,
): { file: string; args: string[] } {
  return { file: runtime.file, args: [...runtime.args, '__view-serve', '--config', config] }
}

/** Dev checkout: (re)build the node-runnable CLI bundle when missing or stale. */
async function ensureDevDist(entry: string, dist: string): Promise<void> {
  if (!(await devDistIsStale(entry, dist))) return
  const projectDir = join(dirname(entry), '..')
  const buildScript = join(projectDir, 'scripts', 'build.ts')
  const bun = await findOnPath('bun')
  if (!bun || !existsSync(buildScript)) return

  // Build output goes to stderr so --json stdout remains valid.
  console.error('(dev) dist/astrale.js is stale — running the official CLI build…')
  const built = await run(bun, [buildScript], { cwd: projectDir })
  if (built.stdout) process.stderr.write(built.stdout)
  if (built.stderr) process.stderr.write(built.stderr)
  if (built.code !== 0) {
    throw new AstraleError(
      'VIEW_START_FAILED',
      `Official CLI build failed with exit code ${built.code}.`,
    )
  }
}

export async function devDistIsStale(entry: string, dist: string): Promise<boolean> {
  if (!existsSync(dist)) return true
  const projectDir = join(dirname(entry), '..')
  const builtAt = statSync(dist).mtimeMs
  const directories = [join(projectDir, 'src'), join(projectDir, 'bin'), join(projectDir, 'vendor')]
  const files = [
    join(projectDir, 'scripts', 'build.ts'),
    join(projectDir, 'package.json'),
    join(projectDir, 'pnpm-lock.yaml'),
  ]
  for (const directory of directories) {
    if (existsSync(directory) && (await newerThan(directory, builtAt))) return true
  }
  return files.some((file) => existsSync(file) && statSync(file).mtimeMs > builtAt)
}

async function newerThan(dir: string, mtimeMs: number): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true })
  for (const item of entries) {
    if (!item.isFile()) continue
    if (statSync(join(item.parentPath, item.name)).mtimeMs > mtimeMs) return true
  }
  return false
}

/** Spawn the detached session server (the CLI re-invoking itself) and wait for it. */
export async function startViewSession(
  view: ResolvedView,
  opts: ViewOpts,
): Promise<ViewSessionRecord> {
  await ensureViewerAssets()
  // An owner-mode session authenticates with no local identity: it starts as the instance root.
  const { identity, target } =
    opts.owner === undefined
      ? await withClientSession(opts, async (context) => context, { principal: 'caller' })
      : { identity: ROOT_IDENTITY.label, target: await resolveViewTarget(opts) }
  const [instances, runtime] = await Promise.all([
    readInstances(),
    opts.serveRuntime ?? resolveServeRuntime(),
  ])
  // Keep the port-allocation lock until the detached child answers its readiness probe: only
  // then is the selected port durably owned and safe for the next CLI process to scan.
  return withViewPortAllocationLock(async () => {
    const port = await findFreePort(VIEW_PORT_BASE, VIEW_PORT_SPAN)
    if (port === null) {
      throw new AstraleError(
        'VIEW_START_FAILED',
        `No free port in ${VIEW_PORT_BASE}-${VIEW_PORT_BASE + VIEW_PORT_SPAN - 1}.`,
        'Close sessions with: astrale view --close --all',
      )
    }
    const id = `v-${randomBytes(3).toString('hex')}`
    const nonce = randomBytes(12).toString('hex')
    const record: ViewSessionRecord = {
      id,
      pid: 0,
      port,
      nonce,
      pageUrl: `http://127.0.0.1:${port}/s/${nonce}/`,
      view,
      instance: opts.instance ?? (opts.url ? opts.url : instances.active),
      identity: opts.creds ? '(pre-signed creds)' : identity,
      createdAt: new Date().toISOString(),
    }
    await saveServeConfig(createViewServeConfig(record, opts, target))
    const logFd = await openSessionLog(id)
    const invocation = viewServeInvocation(runtime, configPath(id))
    const child = spawnHandle(invocation.file, invocation.args, {
      detached: true,
      stdio: ['ignore', logFd, logFd],
    })
    child.unref()
    closeSync(logFd)
    if (!child.pid) {
      throw new AstraleError('VIEW_START_FAILED', 'Failed to spawn the view session server.')
    }
    const live = { ...record, pid: child.pid }
    await saveRecord(live)

    // The session server logs to a file rather than the terminal, so an animation
    // here owns the line and cannot be trampled by the child's output.
    const deadline = Date.now() + READY_TIMEOUT_MS
    const up = await withSpinner('Starting the view session', !isMachine(opts), async () => {
      while (Date.now() < deadline) {
        try {
          const res = await fetch(`${live.pageUrl}state`)
          if (res.ok) return true
        } catch {
          // not up yet
        }
        if (child.exitCode !== null) break
        await sleep(POLL_MS)
      }
      return false
    })
    if (up) return live
    const tail = await readFile(logPath(id), 'utf8').catch(() => '')
    await closeSession(live)
    throw new AstraleError(
      'VIEW_START_FAILED',
      `View session server did not come up.${tail ? `\n--- server log ---\n${tail.slice(-2000)}` : ''}`,
    )
  })
}

export function createViewServeConfig(
  record: ViewSessionRecord,
  opts: Pick<
    ViewOpts,
    | 'allowExternalOrigin'
    | 'allowIdentity'
    | 'as'
    | 'creds'
    | 'frame'
    | 'idleMs'
    | 'instance'
    | 'owner'
    | 'root'
    | 'timeout'
    | 'url'
  >,
  kernelTarget: { url: string; kernelIssuer: string; caFile?: string },
): ViewServeConfig {
  const account = opts.root === true ? undefined : opts.as
  if (opts.owner !== undefined && (opts.allowIdentity?.length || opts.creds || account)) {
    throw new AstraleError(
      'INVALID_OPTION',
      'An owner-mode View runs as the instance root or an impersonated Identity, not as a CLI identity.',
    )
  }
  if (opts.allowIdentity?.length && (opts.creds || !record.identity)) {
    throw new AstraleError(
      'INVALID_OPTION',
      'Identity switching requires a named CLI identity, not --creds.',
    )
  }
  return {
    session: record,
    kernel: {
      url: opts.url,
      instance: opts.instance ?? (opts.url === undefined ? record.instance : undefined),
      // Owner mode mints nothing from a CLI identity: the root token is its only authority.
      as: opts.creds || opts.owner ? undefined : (opts.as ?? record.identity),
      creds: opts.creds,
      timeout: opts.timeout,
    },
    ...(opts.owner === undefined
      ? {}
      : { owner: { instance: opts.owner.instance, admin: opts.owner.admin } }),
    proxy: {
      kernelUrl: kernelTarget.url,
      issuer: kernelTarget.kernelIssuer,
      caFile: kernelTarget.caFile,
      direct: isPublicHttps(kernelTarget.url) && !kernelTarget.caFile,
    },
    externalOrigins: admitExternalOpenOrigins(opts.allowExternalOrigin),
    ...(opts.allowIdentity?.length
      ? { identities: [...new Set([record.identity!, ...opts.allowIdentity])] }
      : {}),
    idleMs: opts.idleMs ?? IDLE_MS,
    ...(opts.frame === undefined ? {} : { frame: opts.frame }),
  }
}

type PageState = { state: string; error?: string }

export async function waitForPageState(record: ViewSessionRecord): Promise<PageState> {
  const deadline = Date.now() + STATE_TIMEOUT_MS
  let last: PageState = { state: 'waiting' }
  while (Date.now() < deadline) {
    try {
      last = (await (await fetch(`${record.pageUrl}state`)).json()) as PageState
      if (
        ['connected', 'plain', 'failed', 'refreshing', 'degraded', 'expired'].includes(last.state)
      ) {
        return last
      }
    } catch {
      // transient
    }
    await sleep(POLL_MS)
  }
  return last
}

/**
 * Public https kernels are dialed directly by the view iframe (the router
 * serves CORS; Chrome's local-network-access rules forbid a public view
 * origin fetching our loopback proxy). Local/self-signed kernels go through
 * the proxy.
 */
function isPublicHttps(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'https:' &&
      !['localhost', '127.0.0.1', '::1', 'host.docker.internal'].includes(parsed.hostname)
    )
  } catch {
    return false
  }
}

function driveHint(headed: boolean): string {
  return `agent-browser --profile ${VIEW_PROFILE}${headed ? ' --headed' : ''}`
}

const PAGE_STATES = new Map([
  ['connected', 'connected (shell handshake, kernel calls live)'],
  ['plain', 'mounted (plain iframe, no shell handshake)'],
  ['mounting', 'still mounting (check again with a snapshot)'],
  ['refreshing', 'renewing the session (View remains mounted)'],
  ['degraded', 'session renewal failed (reconnecting automatically)'],
  ['expired', 'session expired (reconnecting automatically)'],
])

function describeState({ state, error }: PageState): string {
  if (state === 'failed') return `failed — ${error ?? 'unknown error'}`
  return PAGE_STATES.get(state) ?? 'page not loaded yet'
}

async function reportOpened(
  record: ViewSessionRecord,
  state: PageState | null,
  mode: 'agent' | 'system' | 'none',
  opts: ViewOpts,
): Promise<void> {
  if (isMachine(opts)) {
    output(
      {
        session: record,
        state: state?.state ?? 'unopened',
        error: state?.error,
        driver: mode === 'agent' ? { profile: VIEW_PROFILE, headed: !!opts.headed } : mode,
        // The exact command that drives this page; any other agent-browser session is another browser.
        ...(mode === 'agent' ? { drive: driveHint(!!opts.headed) } : {}),
      },
      opts,
    )
    return
  }
  const label = `/:${record.view.route.key}`
  log.success(`View session ${chalk.bold(record.id)} — ${chalk.bold(label)}`)
  log.dim(`  domain    ${record.view.target}`)
  log.dim(
    `  identity  ${record.identity ?? '(default)'}  instance  ${record.instance ?? '(active)'}`,
  )
  log.dim(`  page      ${record.pageUrl}`)
  if (state) log.dim(`  state     ${describeState(state)}`)
  console.log('')
  if (mode === 'agent') {
    console.log(chalk.bold('Drive it:'))
    console.log(`  ${driveHint(!!opts.headed)} snapshot`)
    console.log(`  ${driveHint(!!opts.headed)} click @e3`)
  } else if (mode === 'none') {
    console.log(chalk.bold('Open it:'))
    console.log(`  ${record.pageUrl}`)
  }
  console.log(`${chalk.bold('Close:')}   astrale view --close ${record.id}`)
}

export async function runSnapshotExtras(
  opts: Pick<ViewOpts, 'headed' | 'screenshot' | 'snapshot'>,
): Promise<void> {
  const target = { profile: VIEW_PROFILE, headed: !!opts.headed }
  const settled =
    opts.screenshot || opts.snapshot
      ? await waitForSettledSnapshot(() => ab(['snapshot'], target))
      : null

  if (opts.screenshot) {
    const shot = await ab(['screenshot', opts.screenshot], target)
    if (!shot.ok) log.warn(`screenshot failed: ${shot.error ?? 'unknown error'}`)
    else log.dim(`  screenshot → ${opts.screenshot}`)
  }
  if (opts.snapshot && settled) {
    if (!settled.ok) {
      log.warn(`snapshot failed: ${settled.error ?? 'unknown error'}`)
      return
    }
    console.log(snapshotText(settled) ?? JSON.stringify(settled.data, null, 2))
  }
}

async function closeCommand(opts: ViewOpts): Promise<void> {
  const sessions = await listSessions()
  let targets: ViewSessionRecord[]
  if (opts.all) targets = sessions
  else if (typeof opts.close === 'string') {
    const match = sessions.find((s) => s.id === opts.close)
    if (!match) {
      throw new AstraleError(
        'VIEW_SESSION_NOT_FOUND',
        `No view session "${opts.close}".`,
        'Run: astrale view --sessions',
      )
    }
    targets = [match]
  } else if (sessions.length <= 1) targets = sessions
  else {
    throw new AstraleError(
      'VIEW_SESSION_AMBIGUOUS',
      `${sessions.length} sessions open:\n${sessions
        .map((s) => `  ${s.id}  /:${s.view.route.key}`)
        .join('\n')}`,
      'Pass --close <id> or --close --all.',
    )
  }
  for (const session of targets) await closeSession(session)
  if (isMachine(opts)) output({ closed: targets.map((s) => s.id) }, opts)
  else if (targets.length === 0) log.dim('No view sessions.')
  else log.success(`Closed ${targets.map((s) => s.id).join(', ')}`)
}

async function sessionsCommand(opts: ViewOpts): Promise<void> {
  const sessions = await listSessions()
  if (outputForMachine(sessions, opts)) return
  if (sessions.length === 0) {
    log.dim('No view sessions.')
    return
  }
  for (const s of sessions) {
    console.log(`${chalk.bold(s.id)}  /:${s.view.route.key}  ${chalk.dim(s.pageUrl)}`)
  }
}

async function refreshCommand(opts: ViewOpts): Promise<void> {
  const session = (await listSessions()).find((session) => session.id === opts.refresh)
  if (session === undefined) {
    throw new AstraleError(
      'VIEW_SESSION_NOT_FOUND',
      `No view session "${opts.refresh}".`,
      'Run: astrale view --sessions',
    )
  }
  const response = await fetch(`${session.pageUrl}refresh`, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    throw new AstraleError(
      'VIEW_REFRESH_FAILED',
      'Could not refresh the View; its previous placement is retained.',
    )
  }
  if (isMachine(opts)) output({ session, state: 'refreshing' }, opts)
  else log.success(`Refreshed ${session.id} — ${session.pageUrl}`)
}

export default {
  name: 'view',
  description: 'Open one view in a local browser shell your agent can drive',
  arguments: [
    {
      name: 'spec',
      description: 'ViewPath (/:<origin>:view.<name>) or Domain origin (<origin> or /:<origin>)',
      required: false,
    },
  ],
  options: [
    {
      flags: '--view <name>',
      description: 'With a Domain origin: open this View instead of the Domain entrypoint',
    },
    { flags: '--list', description: "Print the Domain's views; do not open" },
    { flags: '--headed', description: 'Visible agent-browser window' },
    { flags: '--browser', description: 'Open in the system default browser instead' },
    { flags: '--no-open', description: 'Start the session and print the URL only' },
    { flags: '--snapshot', description: 'Print an accessibility snapshot once the view is up' },
    { flags: '--screenshot <file>', description: 'Save a screenshot once the view is up' },
    { flags: '--sessions', description: 'List active view sessions' },
    {
      flags: '--allow-identity <name...>',
      description: 'Allow switching to these local identities in the viewer (reloads the View)',
    },
    {
      flags: '--as-owner',
      description:
        'Open as the instance owner in Admin: run the View as root or as any Identity of the instance',
    },
    {
      flags: '--refresh <id>',
      description: 'Re-resolve and reload an open View in its existing tab',
    },
    {
      flags: '--close [id]',
      description: 'Close a view session (bare: the only open one; with --all: every session)',
    },
    { flags: '--all', description: 'With --close: close every session' },
    {
      flags: '--allow-external-origin <origin...>',
      description: 'Grant this View exact HTTPS origins it may open in a new browser context',
    },
  ],
  afterHelpText: `
What it does:
  Renders ONE view - no GUI, no cookies, no WorkOS. Every View belongs to its
  Domain: a Domain origin opens its entrypoint (or --view <name>), read from
  the Domain's View Nodes, and an explicit ViewPath resolves from authenticated
  installation introspection. A View that shows one node selects it through its
  own internal routing; there is no target node to pass.
  It then starts a loopback session server that supplies the shell
  handshake (real handshake via @astrale-os/shell, token minted from YOUR CLI
  identity, kernel calls proxied), and opens the page headless in agent-browser.
  Driving stays agent-browser's job; auth follows --as/--creds/-i like any kernel
  command.

  A session stays up ~30 min idle (heartbeat while the page is open). The view
  gets exactly what the GUI would hand it: one Domain-bound resolved placement,
  an audience-bound credential for shell mounts, and the kernel endpoint.

  --as-owner opens the View the way the Admin back-office does, on an instance
  you own in Admin: the session server holds the short-lived instance root
  token Admin issues to its owner, resolves the View as root, and runs it as
  Root by default. The viewer's "Open as" picker lists Root, the instance's
  Users and its other Identities (read as root); picking one impersonates it and
  reloads the View. Root and impersonation tokens never reach the browser, and
  every renewal asks Admin again, so a revoked ownership stops the session
  within minutes. It cannot be combined with --as, --creds or --allow-identity.
  --root is the same mode; --as then names the account that owns the instance.

Examples:
  $ astrale view crm.example.dev
  $ astrale view crm.example.dev --view dashboard --snapshot
  $ astrale view /:crm.example.dev:view.dashboard
  $ astrale view /:agents.astrale.app:view.application --as alice
  $ astrale view /:agents.astrale.app:view.application -i acme.on.astrale.cloud --as-owner
  $ astrale view /:integrations.astrale.app:view.application
  $ astrale view crm.example.dev --list
  $ astrale view --list
  $ astrale view --sessions ; astrale view --close --all
  $ astrale view --refresh v-abc123
`,
  action: async (spec: string | undefined, opts: ViewOpts) => {
    if (opts.refresh !== undefined) return refreshCommand(opts)
    if (opts.close !== undefined) return closeCommand(opts)
    if (opts.sessions) return sessionsCommand(opts)
    if (opts.list && !spec) return sessionsCommand(opts)

    if (!spec) {
      throw new AstraleError(
        'MISSING_ARG',
        '`view` needs a ViewPath or Domain origin.',
        'Run: astrale view crm.example.dev --snapshot',
      )
    }
    const wantsAgentBrowser = !opts.list && !opts.browser && opts.open !== false
    if ((opts.snapshot || opts.screenshot) && !wantsAgentBrowser) {
      throw new AstraleError(
        'INVALID_FLAG',
        '--snapshot/--screenshot need the agent-browser page.',
        'Drop --browser/--no-open.',
      )
    }
    if (wantsAgentBrowser && !(await findAgentBrowser())) {
      throw new AgentBrowserMissingError('view', AGENT_BROWSER_REPO, 'use --browser / --no-open')
    }
    // Before any start: agent-browser would leave a daemon born in the sandbox, and the same
    // command run outside it would reach that daemon and fail again.
    if (wantsAgentBrowser && (await chromeBlockedBySandbox())) {
      throw new AstraleError(
        'VIEW_START_FAILED',
        "Chrome cannot start inside this agent's sandbox.",
        'Ask the person to approve running this same command outside the sandbox, or give them the link to the app to open themselves.',
      )
    }

    if (opts.asOwner || opts.root) {
      opts = { ...opts, owner: await establishViewOwner(opts) }
    }
    const { view, candidates } = await resolveSession(spec, opts)
    if (opts.list) {
      if (isMachine(opts)) output(candidates, opts)
      else if (candidates.length === 0) log.dim('This account sees no View of this Domain.')
      else {
        for (const c of candidates) {
          console.log(
            `${chalk.bold(candidateSlug(c))}  ${c.handshake}  ${chalk.dim(c.url)}  ${c.path}`,
          )
        }
      }
      return
    }
    if (!view) throw new InternalError('View resolution completed without a selected view')

    const record = await startViewSession(view, opts)

    let mode: 'agent' | 'system' | 'none' = 'none'
    if (wantsAgentBrowser) {
      mode = 'agent'
      const opened = await ab(['open', record.pageUrl], {
        profile: VIEW_PROFILE,
        headed: !!opts.headed,
      })
      if (!opened.ok) {
        await closeSession(record)
        throw new AstraleError(
          'VIEW_START_FAILED',
          `agent-browser could not open the page: ${opened.error ?? 'unknown error'}`,
        )
      }
    } else if (opts.browser) {
      mode = 'system'
      openUrl(record.pageUrl)
    }

    const state = mode === 'none' ? null : await waitForPageState(record)
    if (state?.state === 'failed') {
      await reportOpened(record, state, mode, opts)
      if (opts.debug) {
        const tail = await readFile(logPath(record.id), 'utf8').catch(() => '')
        if (tail) console.error(`--- server log ---\n${tail.slice(-3000)}`)
      }
      await closeSession(record)
      process.exit(1)
    }
    await reportOpened(record, state, mode, opts)
    if (mode === 'agent') await runSnapshotExtras(opts)
  },
} satisfies CommandDefinition
