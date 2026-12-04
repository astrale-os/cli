/**
 * How an app launches a Studio, reaches it and stops it: the contract `astrale studio --embedded`
 * keeps with whatever starts it, a desktop shell above all (studio/README.md, "Embedding").
 *
 * The CLI, the server and the page import it from here; an app written in another language reads
 * it from the README, and `scripts/studio-conformance.mjs` checks a real binary against it. A
 * change that an app built against an earlier version would misread raises `STUDIO_CONTRACT`.
 */

/**
 * The version of this contract, the first thing an embedded launch says (`hello`).
 *
 * 2: the token is handed on stdin, never in the environment; `committed` says when to show the
 * window, `rendered` is paint telemetry alone; `ready` is announced only after the server proved
 * it holds this launch's secret; the NDJSON events are `--embedded`'s alone.
 */
export const STUDIO_CONTRACT = 2

/**
 * How the app hands the per-launch token: the first line it writes on the CLI's stdin, the pipe it
 * holds, ended by `\n`. Never in the environment, where a process inspector reads it for the
 * process's whole life, nor on the command line. The CLI hands it to its server on their private
 * channel; no process either of them starts receives it.
 */
export const STUDIO_TOKEN_TRANSPORT = 'stdin' as const

/**
 * Contract 1's environment variable for the token. Refused under contract 2: a launch that finds
 * it fails `STUDIO_TOKEN_MISSING`, and the variable is removed before any process is started.
 */
export const STUDIO_TOKEN_ENV = 'ASTRALE_STUDIO_TOKEN'

/** The shortest token accepted: 32 characters, e.g. 16 random bytes in hex. */
export const STUDIO_TOKEN_MIN_LENGTH = 32

/** The longest token accepted, so a line that never ends is refused rather than read forever. */
export const STUDIO_TOKEN_MAX_LENGTH = 512

/** What a token may hold: printable ASCII, no space. */
export const STUDIO_TOKEN_PATTERN = /^[\x21-\x7e]+$/

/** How long the CLI waits for the token's line on stdin before it refuses the launch. */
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
  /**
   * `--embedded` without a token line on stdin in time, a token that is not one, or a token in
   * `STUDIO_TOKEN_ENV`
   */
  tokenMissing: 5,
  /** stopped by SIGINT */
  interrupted: 130,
  /** stopped by SIGTERM */
  terminated: 143,
} as const

export type StudioExit = (typeof STUDIO_EXIT)[keyof typeof STUDIO_EXIT]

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
 * and an `error` if the Studio fails. Every event carries the launch generation it belongs to.
 */
export type StudioLaunchEvent =
  | StudioHello
  | StudioListening
  | StudioProgress
  | StudioReady
  | StudioCommitted
  | StudioRendered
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

/** Where the launch is. `index` counts the Project's Domains as they are read. */
export interface StudioProgress extends LaunchEventBase {
  event: 'progress'
  phase: 'assets' | 'server' | 'index'
  done?: number
  total?: number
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
 * What the server tells `astrale studio` on the private channel (fd 3) it is started with, one
 * JSON object per line of at most `STUDIO_EVENT_MAX_BYTES`. Not part of the app's contract: the
 * CLI turns them into events. `bound` comes first; `indexed` once, carrying the page's first
 * bootstrap under a token, which never goes over HTTP to the CLI. `group` names each process group
 * the server holds (`held`) and lets go (`released`): a server that dies with groups held has them
 * put down by the CLI.
 */
export type ServerReport =
  | { bound: { port: number; pid: number } }
  | { indexing: { done: number; total: number } }
  | { indexed: { failed: number; bootstrap?: string } }
  | { committed: true }
  | { rendered: true }
  | { group: { held: number } | { released: number } }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

/** One report as the channel carried it, checked: the report, or undefined when it is not one. */
export function serverReportOf(value: unknown): ServerReport | undefined {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length !== 1) return undefined
  const [key] = keys
  const body = value[key!]
  switch (key) {
    case 'bound':
      return isRecord(body) &&
        count(body.port) &&
        body.port > 0 &&
        body.port <= 65535 &&
        count(body.pid) &&
        body.pid > 0
        ? { bound: { port: body.port, pid: body.pid } }
        : undefined
    case 'indexing':
      return isRecord(body) && count(body.done) && count(body.total)
        ? { indexing: { done: body.done, total: body.total } }
        : undefined
    case 'indexed':
      if (!isRecord(body) || !count(body.failed)) return undefined
      if (body.bootstrap === undefined) return { indexed: { failed: body.failed } }
      return typeof body.bootstrap === 'string' && STUDIO_SECRET_PATTERN.test(body.bootstrap)
        ? { indexed: { failed: body.failed, bootstrap: body.bootstrap } }
        : undefined
    case 'committed':
      return body === true ? { committed: true } : undefined
    case 'rendered':
      return body === true ? { rendered: true } : undefined
    case 'group':
      if (!isRecord(body) || Object.keys(body).length !== 1) return undefined
      if (count(body.held) && body.held > 1) return { group: { held: body.held } }
      if (count(body.released) && body.released > 1) return { group: { released: body.released } }
      return undefined
    default:
      return undefined
  }
}
