/**
 * How an app launches a Studio, reaches it and stops it: the contract `astrale studio --embedded`
 * keeps with whatever starts it, a desktop shell above all (studio/README.md, "Embedding").
 *
 * The CLI, the server and the page import it from here; an app written in another language reads
 * it from the README, and `scripts/studio-conformance.mjs` checks a real binary against it. A
 * change that an app built against an earlier version would misread raises `STUDIO_CONTRACT`.
 */

/** The version of this contract, the first thing an embedded launch says (`hello`). */
export const STUDIO_CONTRACT = 1

/**
 * The environment variable the app passes the per-launch token in. It is read once at start and
 * removed from the environment, so no process the Studio starts inherits it.
 */
export const STUDIO_TOKEN_ENV = 'ASTRALE_STUDIO_TOKEN'

/** The shortest token accepted: 32 characters, e.g. 16 random bytes in hex. */
export const STUDIO_TOKEN_MIN_LENGTH = 32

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
  /** `--embedded` without a token, or a token shorter than `STUDIO_TOKEN_MIN_LENGTH` */
  tokenMissing: 5,
  /** stopped by SIGINT */
  interrupted: 130,
  /** stopped by SIGTERM */
  terminated: 143,
} as const

export type StudioExit = (typeof STUDIO_EXIT)[keyof typeof STUDIO_EXIT]

/**
 * The events `astrale studio --embedded` (and `--json`) writes to stdout, one JSON object per
 * line, and nothing else. `hello` comes first; then `listening`, `progress`, and `ready` or one
 * `error`; after `ready`, `rendered` each time a page of this launch has drawn, and an `error` if
 * the Studio fails. Every event carries the launch generation it belongs to.
 */
export type StudioLaunchEvent =
  | StudioHello
  | StudioListening
  | StudioProgress
  | StudioReady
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
 * The Studio is indexed and answered this launch's token: the app may load `url` now, presenting
 * `bootstrap` once (see `STUDIO_BOOTSTRAP_HEADER`).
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

/** A page of this launch has drawn its first screen. */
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
  /** `POST`, with the session: the page has drawn its first screen */
  rendered: '/api/launch/rendered',
} as const

export interface StudioBootstrap {
  bootstrap: string
  expiresInMs: number
}

/**
 * What the server tells `astrale studio` on the private channel (fd 3) it is started with, one
 * JSON object per line. Not part of the app's contract: the CLI turns them into events.
 */
export type ServerReport =
  | { bound: { port: number; pid: number } }
  | { indexing: { done: number; total: number } }
  | { indexed: { failed: number } }
  | { rendered: true }
