/**
 * How an app launches a Studio, reaches it and stops it: the contract `astrale studio --embedded`
 * keeps with whatever starts it, a desktop shell above all (studio/README.md, "Embedding").
 *
 * The CLI, the server and the page import it from here; an app written in another language reads
 * it from the README, and `scripts/studio-conformance.mjs` checks a real binary against it. A
 * change that an app built against an earlier version would misread raises `STUDIO_CONTRACT`.
 */

import { isJsonRecord } from '../json'

/** The version of this contract, the first thing an embedded launch says (`hello`). */
export const STUDIO_CONTRACT = 5

/** The shortest token accepted: 32 characters, e.g. 16 random bytes in hex. */
export const STUDIO_TOKEN_MIN_LENGTH = 32

/** The longest token accepted, so a line that never ends is refused rather than read forever. */
export const STUDIO_TOKEN_MAX_LENGTH = 512

/** What a token may hold: printable ASCII, no space. */
export const STUDIO_TOKEN_PATTERN = /^[\x21-\x7e]+$/

/**
 * How the app hands the per-launch token: the first line it writes on the CLI's stdin, the pipe it
 * holds, ended by `\n`. Never in the environment, where a process inspector reads it for the
 * process's whole life, nor on the command line. The CLI hands it to its server on their private
 * channel; no process either of them starts receives it. The CLI waits this long for that line
 * before it refuses the launch.
 */
export const STUDIO_TOKEN_WAIT_MS = 10_000

/**
 * The environment variable an app may name its launch generation in. Every event carries it, and
 * `/api/launch` answers it, so a late event or a stale server is told from this launch's. Without
 * it, the CLI draws one.
 */
export const STUDIO_LAUNCH_ENV = 'ASTRALE_STUDIO_LAUNCH'

/** What a launch generation may be: short, printable, safe in a log. */
export const STUDIO_LAUNCH_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/

/** The longest event line, newline excluded. An app reads a longer one as a broken stream. */
export const STUDIO_EVENT_MAX_BYTES = 4096

/** What the exit status of `astrale studio` says. */
export const STUDIO_EXIT = {
  /** stopped because its app went away: stdin closed, or the app's process ended */
  stopped: 0,
  /** anything else: the server failed to start, timed out, or stopped on its own */
  failed: 1,
  /** the flags do not go together */
  usage: 2,
  /** the port asked for is taken, or no port of the range is free */
  portBusy: 3,
  /** the folder named does not exist, or holds no Project */
  badFolder: 4,
  /** `--embedded` without a token line on stdin in time, or a token that is not one */
  tokenMissing: 5,
  /** stopped by SIGINT */
  interrupted: 130,
  /** stopped by SIGTERM */
  terminated: 143,
} as const

/**
 * How long a launch may go quiet before the CLI gives it up (`STUDIO_TIMEOUT`, exit 1): `bindMs`
 * from the server's start to its bind (`listening`), then `quietMs` from each report of the index
 * to the next (`listening`, each `progress` of phase `index`), until `ready`. A large Project takes
 * as long as it keeps reporting. `hello` carries it: an app that keeps a deadline of its own resets
 * it on every event and allows at least this, so the CLI's is the one that ends a launch.
 */
export const STUDIO_LAUNCH_BUDGET = { bindMs: 60_000, quietMs: 180_000 } as const

interface StudioLaunchBudget {
  bindMs: number
  quietMs: number
}

/**
 * How a Studio stops, whoever asks: the CLI gives its server `supervisorMs` from the first stop
 * signal before it kills the server's process group; the server finishes within `serverMs`, its
 * View sessions handed back alongside its children put down, these given `childGraceMs` between
 * SIGTERM and SIGKILL.
 */
export const STUDIO_STOP_MS = { supervisorMs: 5_000, serverMs: 4_000, childGraceMs: 2_000 } as const

/**
 * The events `astrale studio --embedded` writes to stdout, one JSON object per line, and nothing
 * else. `hello` comes first; then `listening`, `progress`, and `ready` or one `error`; after
 * `ready`, `committed` and `rendered` each time a page of this launch has shown its first screen,
 * `workspace` each time the Studio opens another Project, and an `error` if the Studio fails.
 * Every event carries the launch generation it belongs to.
 */
export type StudioLaunchEvent =
  | StudioHello
  | StudioListening
  | StudioProgress
  | StudioReady
  | StudioCommitted
  | StudioRendered
  | StudioWorkspace
  | StudioLaunchError

interface LaunchEventBase {
  /** this launch's generation: `ASTRALE_STUDIO_LAUNCH`, or one the CLI drew */
  launch: string
}

/** First line, before anything else is tried: the contract this binary keeps. */
export interface StudioHello extends LaunchEventBase {
  event: 'hello'
  contract: number
  /** the CLI's version */
  cli: string
  /** `astrale studio` itself: the process the app signals */
  pid: number
  /** how long the launch may go quiet before the CLI gives it up (`STUDIO_LAUNCH_BUDGET`) */
  budget: StudioLaunchBudget
}

/** The server bound its port. Not ready yet: nothing may be loaded before `ready`. */
export interface StudioListening extends LaunchEventBase {
  event: 'listening'
  /** `http://127.0.0.1:<port>`, the only origin the Studio answers */
  url: string
  port: number
  /** the server process */
  server: number
}

/**
 * How far the Studio is in reading the open Project's Domains: `done` of `total` have landed, each
 * read, from its cache or not, or failed. `remainingMs` is how long the rest should take, at the
 * pace they have landed so far: absent until that pace is steady (the first Domains land as the
 * Studio's readers warm up, and a Domain read from its cache lands at once), and absent once the
 * time it gave has run out. Never a guess: shown, it is a measure.
 */
export interface IndexProgress {
  done: number
  total: number
  remainingMs?: number
}

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

/** An index progress as a channel carried it, checked: the progress, or undefined. */
export function indexProgressOf(value: unknown): IndexProgress | undefined {
  if (!isJsonRecord(value) || !count(value.done) || !count(value.total)) return undefined
  if (value.done > value.total) return undefined
  if (value.remainingMs === undefined) return { done: value.done, total: value.total }
  return count(value.remainingMs)
    ? { done: value.done, total: value.total, remainingMs: value.remainingMs }
    : undefined
}

/**
 * Where the launch is. `index` says how far the Project's Domains are read (`IndexProgress`), one
 * event as each lands or fails.
 */
export interface StudioProgress extends LaunchEventBase, Partial<IndexProgress> {
  event: 'progress'
  phase: 'assets' | 'server' | 'index'
}

/**
 * The Studio is indexed, and the server on `port` proved it holds this launch's secret: the app
 * may load `url` now, presenting `bootstrap` once (see `STUDIO_BOOTSTRAP_HEADER`).
 */
export interface StudioReady extends LaunchEventBase {
  event: 'ready'
  contract: number
  url: string
  port: number
  /** `astrale studio` */
  pid: number
  /** the server process */
  server: number
  mode: 'prod' | 'dev'
  /** the Project opened at launch; null when the Studio starts with none */
  workspace: string | null
  /** Domains that could not be indexed; the Studio shows why */
  failed: number
  /** under a token: the one-use credential that loads the page, spent by the first load */
  bootstrap?: string
}

/**
 * A page of this launch has its first screen in the document (React committed it): the app shows
 * its window now. Sent from the commit itself, so it comes whether the window is visible or not.
 * Only a page that holds this launch's session sends it: a page the API refused (no session, or a
 * spent one) shows its refusal, and never says it is committed (`STUDIO_SCREEN_ATTRIBUTE`).
 */
export interface StudioCommitted extends LaunchEventBase {
  event: 'committed'
}

/**
 * A page of this launch has painted its first screen: telemetry alone. A hidden window paints
 * nothing, so it may come only once the window is shown, or never; never wait on it to show one.
 */
export interface StudioRendered extends LaunchEventBase {
  event: 'rendered'
}

/**
 * The Studio has another Project open: `workspace` is its folder, as `/api/launch` answers it as
 * `project` from now on. Said after `ready` for every Project the Studio opens, whoever asked: the
 * page's folder menu, its Projects home, or the app (`POST /api/project/open`). The Project
 * opened at launch is `ready`'s `workspace`. The app's title, its reveal in the file manager and
 * the folder it relaunches follow this event, never a guess of its own.
 */
export interface StudioWorkspace extends LaunchEventBase {
  event: 'workspace'
  workspace: string
}

/** The launch failed, or the Studio did after `ready`. The process exits with `exit` next. */
export interface StudioLaunchError extends LaunchEventBase {
  event: 'error'
  /** a stable code: `INVALID_FLAG`, `STUDIO_PORT_BUSY`, `STUDIO_TIMEOUT`… */
  code: string
  /** one sentence, without any secret */
  message: string
  exit: number
}

/** What `GET /api/launch` answers: this launch, and whether a Project is open. */
export interface LaunchState {
  contract: number
  /** the launch generation the server was started for */
  launch: string | null
  /** the server's own process */
  pid: number
  /** the folder of the Project open now; null while none is */
  project: string | null
  /** whether the Project's Domains are indexed (true while none is open) */
  indexed: boolean
  /**
   * how far the Domains being read now are, at launch or in a folder opened since; null while none
   * is
   */
  index: IndexProgress | null
  auth: 'token' | 'none'
  /** what is under way that stopping the Studio would cut short; empty when nothing is */
  work: StudioWork[]
}

/**
 * Something under way in the open Project that stopping the Studio would cut short: an agent turn
 * (`count` chats have one), a Publish (of `domains`), or another folder being opened. The Studio
 * refuses to open another folder while any is; an app asks before it closes the Studio.
 */
export type StudioWork =
  | { kind: 'agent-turn'; count: number }
  | { kind: 'publish'; domains: string[] }
  | { kind: 'opening' }

/**
 * What `POST /api/launch/close` answers, with the bearer alone: the close disposition. `closing`
 * when nothing is under way, or when the app said to interrupt it (`{ "interrupt": true }`); then
 * `work` is what the close cuts short, and the Studio starts no new work (an agent turn, a Publish,
 * another folder) for `STUDIO_CLOSE_HOLD_MS`, or until the app takes the close back
 * (`DELETE /api/launch/close`). Else not `closing`, answered 409, with the work under way, and
 * nothing changes: the app asks its owner, then asks again with `interrupt`, or does not close.
 */
export interface StudioClose {
  closing: boolean
  work: StudioWork[]
}

/**
 * How long a close the Studio granted holds new work off: the app ends the launch within it (it
 * takes `STUDIO_STOP_MS.supervisorMs` at most), or asks again.
 */
export const STUDIO_CLOSE_HOLD_MS = 30_000

/**
 * The attribute on the page's `<html>` that names its first screen, set with
 * `data-studio-committed` and never changed after: `project` (a Project's Studio), `home` (the
 * Projects home, no Project open) or `refused` (the API refused this page: no session, or one
 * that is not this launch's; the screen says why, and is no usable Studio). An app that reads the
 * document rather than the `committed` event (after a reload, say) tells a usable first screen by
 * this, not by `data-studio-committed` alone.
 */
export const STUDIO_SCREEN_ATTRIBUTE = 'data-studio-screen'

export type StudioScreen = 'project' | 'home' | 'refused'

/**
 * The ports a View preview is served on (`astrale view`, one session per port), and so the only
 * origins the page frames: the Studio's content security policy names them (`frame-src`), and an
 * app admits them in a frame and nothing else of the loopback.
 */
export const STUDIO_VIEW_PORTS = { first: 4419, count: 20 } as const

/** The origins a View preview may come from: `http://127.0.0.1:<port>`, each of `STUDIO_VIEW_PORTS`. */
export const studioViewOrigins = (): string[] =>
  Array.from(
    { length: STUDIO_VIEW_PORTS.count },
    (_, at) => `http://127.0.0.1:${STUDIO_VIEW_PORTS.first + at}`,
  )

/**
 * The window global an app that draws its window controls over the page (an overlay title bar)
 * defines in an initialization script, before the page's own script runs: a `StudioHostChrome`.
 * A global, because such a script may run before the document has an `<html>` to mark.
 */
export const STUDIO_HOST_CHROME = '__ASTRALE_STUDIO_HOST_CHROME__'

/** The window controls an app draws over the page. */
export interface StudioHostChrome {
  /** the room, in CSS pixels, its controls take at the start of the top bar (0 to 400) */
  insetStart: number
}

/**
 * The header the app loads the page with, carrying a one-use bootstrap credential. Only on the
 * main document of the reported origin, never in a URL; a redirect is never answered to it.
 */
export const STUDIO_BOOTSTRAP_HEADER = 'x-astrale-studio-bootstrap'

/** The header every request of the page carries: the session the bootstrap handed it. */
export const STUDIO_SESSION_HEADER = 'x-astrale-studio-session'

/** The `<meta>` the page reads its session from, in the document a bootstrap loaded. */
export const STUDIO_SESSION_META = 'astrale-studio-session'

/** How long a bootstrap can wait before it is spent: it is spent once. */
export const STUDIO_BOOTSTRAP_TTL_MS = 2 * 60_000

/** The routes of a token-guarded Studio. */
export const SESSION_ROUTES = {
  /** `POST`, with the launch token as a bearer: answers a `StudioBootstrap` */
  bootstrap: '/api/session/bootstrap',
  /** `POST`, with the session: the page's first screen is in the document */
  committed: '/api/launch/committed',
  /** `POST`, with the session: the page has painted its first screen */
  rendered: '/api/launch/rendered',
  /** `POST` (`{ "page", "shown" }`), with the session: what the page shows now (`StudioShown`) */
  shown: '/api/launch/shown',
  /**
   * `POST` (`{ "interrupt"?: boolean }`), with the launch token as a bearer: a `StudioClose`.
   * `DELETE`, with the bearer: the app takes back a close it asked for.
   */
  close: '/api/launch/close',
  /**
   * `GET` with `STUDIO_CHALLENGE_HEADER`, no credential: a `LaunchProof`. How the CLI tells its
   * server from whatever else answers the port, before anything secret goes over HTTP.
   */
  proof: '/api/launch/proof',
} as const

/** The header the CLI's fresh challenge goes in, to `SESSION_ROUTES.proof`. */
export const STUDIO_CHALLENGE_HEADER = 'x-astrale-studio-challenge'

/** What a challenge may be: 22 to 128 base64url characters (16 random bytes or more). */
export const STUDIO_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{22,128}$/

/** What a bootstrap or a session is: 43 base64url characters, 32 random bytes. */
export const STUDIO_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/

/**
 * What `SESSION_ROUTES.proof` answers: the launch as `LaunchState` says it, and `proof`, the
 * HMAC-SHA256 under the proof key the CLI handed its server on their private channel of
 * `launchProofText(claims, challenge)`, in base64url (the claims: the proof without `proof`). Only the server the CLI started holds
 * the key; the key guards nothing else, so the route hands nothing an asker can use.
 */
export interface LaunchProof {
  contract: number
  launch: string | null
  pid: number
  port: number
  indexed: boolean
  auth: 'token' | 'none'
  proof: string
}

/** The text a proof signs: every claim it carries, and the challenge it answers. */
export const launchProofText = (claims: Omit<LaunchProof, 'proof'>, challenge: string): string =>
  [
    'astrale-studio-proof/2',
    claims.contract,
    claims.launch ?? '',
    claims.pid,
    claims.port,
    claims.indexed ? 'indexed' : 'indexing',
    claims.auth,
    challenge,
  ].join('\n')

export interface StudioBootstrap {
  bootstrap: string
  expiresInMs: number
}

/**
 * What `astrale studio` tells its server first on their private channel (fd 3), one JSON line,
 * under `--embedded`: the app's token, and the key the server proves itself with. Nothing else is
 * ever written there; the CLI's end closing is its end.
 */
export interface ServerGrant {
  grant: { token: string; proofKey: string }
}

/**
 * What a Studio's page shows, as `astrale studio status` says it: Build or Live, and in Live the
 * instance, whom it is viewed as (a name, never an id; none for its root), and the origins of the
 * Project's Domains the instance runs behind their code, which an install would bring level: none
 * when it runs them all as they are, null when that is not known.
 */
export interface StudioShown {
  readonly mode: 'build' | 'live'
  readonly instance?: string
  readonly viewAs?: string
  readonly behind?: readonly string[] | null
}

/** A page's own id, which its events stream and its `shown` reports carry. */
export const STUDIO_PAGE_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** The longest name `StudioShown` carries: an instance, an Identity, an origin. */
const SHOWN_NAME_MAX_LENGTH = 253

const shownName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= SHOWN_NAME_MAX_LENGTH &&
  // oxlint-disable-next-line no-control-regex
  !/[\u0000-\u001f\u007f]/.test(value)

/**
 * What a page shows, checked: the `StudioShown`, or undefined when it is not one, or when its
 * report would run past `STUDIO_EVENT_MAX_BYTES`. Build says nothing more than its mode.
 */
export function studioShownOf(value: unknown): StudioShown | undefined {
  if (!isJsonRecord(value)) return undefined
  const { mode, instance, viewAs, behind, ...rest } = value
  if (Object.keys(rest).length > 0) return undefined
  if (mode === 'build')
    return instance === undefined && viewAs === undefined && behind === undefined
      ? { mode }
      : undefined
  if (mode !== 'live') return undefined
  if (instance !== undefined && !shownName(instance)) return undefined
  if (viewAs !== undefined && !shownName(viewAs)) return undefined
  if (
    behind !== undefined &&
    behind !== null &&
    !(Array.isArray(behind) && behind.every(shownName))
  )
    return undefined
  const shown: StudioShown = {
    mode,
    ...(instance === undefined ? {} : { instance }),
    ...(viewAs === undefined ? {} : { viewAs }),
    ...(behind === undefined ? {} : { behind: behind === null ? null : [...behind] }),
  }
  return new TextEncoder().encode(JSON.stringify({ shown })).length < STUDIO_EVENT_MAX_BYTES
    ? shown
    : undefined
}

/**
 * What the server tells `astrale studio` on the private channel (fd 3) it is started with, one
 * JSON object per line of at most `STUDIO_EVENT_MAX_BYTES`. Not part of the app's contract: the
 * CLI turns them into events. `bound` comes first; `indexed` once, carrying the page's first
 * bootstrap under a token, which never goes over HTTP to the CLI. `workspace` names each folder the
 * Studio opens once bound. `shown` says what the page last active shows, once bound, each time it
 * changes; null once no page says. `group` names each process group the server holds (`held`) and
 * lets go (`released`): a server that dies with groups held has them put down by the CLI.
 */
export type ServerReport =
  | { bound: { port: number; pid: number } }
  | { indexing: IndexProgress }
  | { indexed: { failed: number; bootstrap?: string } }
  | { committed: true }
  | { rendered: true }
  | { workspace: { root: string } }
  | { shown: StudioShown | null }
  | { group: { held: number } | { released: number } }

/**
 * The longest folder the Studio opens once launched (macOS's `PATH_MAX`), so the report that names
 * it and the event it becomes each fit their line, whatever its characters.
 */
export const STUDIO_FOLDER_MAX_LENGTH = 1024

/**
 * A folder a `workspace` report may name: a full path of at most `STUDIO_FOLDER_MAX_LENGTH`, without
 * a control character. The Studio opens no other once launched.
 */
export const reportableFolder = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= STUDIO_FOLDER_MAX_LENGTH &&
  (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)) &&
  // oxlint-disable-next-line no-control-regex
  !/[\u0000-\u001f\u007f]/.test(value)

/** One report as the channel carried it, checked: the report, or undefined when it is not one. */
export function serverReportOf(value: unknown): ServerReport | undefined {
  if (!isJsonRecord(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length !== 1) return undefined
  const [key] = keys
  const body = value[key!]
  switch (key) {
    case 'bound':
      return isJsonRecord(body) &&
        count(body.port) &&
        body.port > 0 &&
        body.port <= 65535 &&
        count(body.pid) &&
        body.pid > 0
        ? { bound: { port: body.port, pid: body.pid } }
        : undefined
    case 'indexing': {
      const indexing = indexProgressOf(body)
      return indexing === undefined ? undefined : { indexing }
    }
    case 'indexed':
      if (!isJsonRecord(body) || !count(body.failed)) return undefined
      if (body.bootstrap === undefined) return { indexed: { failed: body.failed } }
      return typeof body.bootstrap === 'string' && STUDIO_SECRET_PATTERN.test(body.bootstrap)
        ? { indexed: { failed: body.failed, bootstrap: body.bootstrap } }
        : undefined
    case 'committed':
      return body === true ? { committed: true } : undefined
    case 'rendered':
      return body === true ? { rendered: true } : undefined
    case 'workspace':
      return isJsonRecord(body) && Object.keys(body).length === 1 && reportableFolder(body.root)
        ? { workspace: { root: body.root } }
        : undefined
    case 'shown': {
      if (body === null) return { shown: null }
      const shown = studioShownOf(body)
      return shown === undefined ? undefined : { shown }
    }
    case 'group':
      if (!isJsonRecord(body) || Object.keys(body).length !== 1) return undefined
      if (count(body.held) && body.held > 1) return { group: { held: body.held } }
      if (count(body.released) && body.released > 1) return { group: { released: body.released } }
      return undefined
    default:
      return undefined
  }
}
