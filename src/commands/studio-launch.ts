/**
 * The embedding contract on the side of `astrale studio`: what a launch opens, which token guards
 * it, the launch generation, what the server is told, the events written to stdout, and the exit
 * status of each failure. The contract itself is written in `studio/shared/contracts/launch.ts`
 * and studio/README.md ("Embedding"); the server keeps its half in `studio/server/launch/`.
 *
 * `--embedded` is read here once, into a plan; the command does what the plan says.
 */
import { randomUUID } from 'node:crypto'
import { fstatSync, writeSync } from 'node:fs'
import { resolve } from 'node:path'

import pkg from '../../package.json' with { type: 'json' }
import {
  eitherLink,
  noParent,
  parentPidLink,
  stdinLink,
  type ParentLink,
} from '../../studio/server/launch/parent'
import {
  SESSION_ROUTES,
  STUDIO_CONTRACT,
  STUDIO_EVENT_MAX_BYTES,
  STUDIO_EXIT,
  STUDIO_LAUNCH_ENV,
  STUDIO_LAUNCH_PATTERN,
  STUDIO_TOKEN_ENV,
  STUDIO_TOKEN_MIN_LENGTH,
  type LaunchState,
  type ServerReport,
  type StudioBootstrap,
  type StudioLaunchEvent,
} from '../../studio/shared/contracts/launch'
import { AstraleError } from '../errors'
import { isMachine, type RawOutputOpts } from '../lib/terminal/output'

export interface StudioLaunchOpts extends RawOutputOpts {
  embedded?: boolean
  open?: boolean
  dev?: boolean
  install?: boolean
}

/** What one `astrale studio` launches, decided before anything starts. */
export interface StudioLaunchPlan {
  /** the Project to open, as named on the command line (resolved); null opens none */
  readonly target: string | null
  /** shown by an app: a token guards it, the server answers its bound origin alone */
  readonly embedded: boolean
  /** the launch token, taken out of this process's environment; only under `--embedded` */
  readonly token?: string
  /** this launch's generation, on every event */
  readonly launch: string
  /** stdout carries the events alone; everything else goes to stderr */
  readonly machine: boolean
  /** the app holds a pipe on stdin: the server inherits it and watches it too */
  readonly stdinPiped: boolean
}

/**
 * This launch's generation: the app's (`ASTRALE_STUDIO_LAUNCH`), else one drawn here. Read before
 * anything else, so even a refused launch says which launch it refuses.
 */
export function launchGenerationOf(env: NodeJS.ProcessEnv): { launch: string; refused?: string } {
  const named = env[STUDIO_LAUNCH_ENV]
  delete env[STUDIO_LAUNCH_ENV]
  if (named === undefined) return { launch: randomUUID() }
  if (STUDIO_LAUNCH_PATTERN.test(named)) return { launch: named }
  return {
    launch: randomUUID(),
    refused: `${STUDIO_LAUNCH_ENV} must be 1 to 64 letters, digits or _.:- characters.`,
  }
}

/** Whether this process's stdin is a pipe or a socket: what an app holds, unlike a terminal. */
export function stdinIsPipe(): boolean {
  try {
    const stdin = fstatSync(0)
    return stdin.isFIFO() || stdin.isSocket()
  } catch {
    return false
  }
}

/**
 * The plan for a launch. Without a path, a terminal opens the current folder when it holds a
 * Project and none otherwise; an embedded launch opens none, since an app's working folder means
 * nothing to its reader. The token is removed from `env` here, whatever the mode, so no process
 * this one starts inherits it; under `--embedded` the server is handed it explicitly, otherwise
 * it is ignored.
 */
export async function planStudioLaunch(
  pathArg: string | undefined,
  opts: StudioLaunchOpts,
  env: NodeJS.ProcessEnv,
  options: {
    cwd: string
    launch: string
    stdinPiped: boolean
    holdsProject: (folder: string) => Promise<boolean>
  },
): Promise<StudioLaunchPlan> {
  const embedded = opts.embedded === true
  const token = env[STUDIO_TOKEN_ENV]
  delete env[STUDIO_TOKEN_ENV]
  if (embedded) {
    const clash = opts.open
      ? ['--open', 'the app that starts the Studio shows it']
      : opts.dev
        ? ['--dev', 'an app shows the built Studio']
        : opts.install
          ? ['--install', 'the Studio installs dependencies when asked']
          : undefined
    if (clash)
      throw new AstraleError(
        'INVALID_FLAG',
        `${clash[0]} cannot be combined with --embedded: ${clash[1]}.`,
      )
    if (token === undefined)
      throw new AstraleError(
        'STUDIO_TOKEN_MISSING',
        `--embedded needs a launch token in ${STUDIO_TOKEN_ENV}.`,
        `Pass ${STUDIO_TOKEN_MIN_LENGTH} or more random characters in its environment, never on the command line.`,
      )
    if (token.length < STUDIO_TOKEN_MIN_LENGTH)
      throw new AstraleError(
        'STUDIO_TOKEN_MISSING',
        `${STUDIO_TOKEN_ENV} holds ${token.length} characters: a launch token holds at least ${STUDIO_TOKEN_MIN_LENGTH}.`,
      )
  }

  const target =
    pathArg !== undefined
      ? resolve(options.cwd, pathArg)
      : !embedded && (await options.holdsProject(options.cwd))
        ? options.cwd
        : null
  return {
    target,
    embedded,
    ...(embedded && token !== undefined ? { token } : {}),
    launch: options.launch,
    machine: embedded || isMachine(opts),
    stdinPiped: embedded && options.stdinPiped,
  }
}

/** Whether `folder` holds a Project: a Domain the Studio would open. */
export async function holdsProject(folder: string): Promise<boolean> {
  const { resolveTarget } = await import('../../studio/server/workspace/scan')
  return resolveTarget(folder).length > 0
}

/** The exit status the contract names for a failure of `astrale studio`. */
export function studioExitOf(error: AstraleError): number {
  switch (error.code) {
    case 'INVALID_FLAG':
      return STUDIO_EXIT.usage
    case 'STUDIO_PORT_BUSY':
      return STUDIO_EXIT.portBusy
    case 'FILE_NOT_FOUND':
    case 'STUDIO_NO_PROJECT':
      return STUDIO_EXIT.badFolder
    case 'STUDIO_TOKEN_MISSING':
      return STUDIO_EXIT.tokenMissing
    default:
      return STUDIO_EXIT.failed
  }
}

/** The refusals a server that could not start exits with, by status. */
const SERVER_REFUSALS: Record<number, string> = {
  [STUDIO_EXIT.usage]: 'INVALID_FLAG',
  [STUDIO_EXIT.portBusy]: 'STUDIO_PORT_BUSY',
  [STUDIO_EXIT.badFolder]: 'STUDIO_NO_PROJECT',
  [STUDIO_EXIT.tokenMissing]: 'STUDIO_TOKEN_MISSING',
}

/**
 * The failure a server's exit before it was ready says, when it is a refusal the contract names:
 * `astrale studio` exits with the same status. The server wrote its reason to stderr.
 */
export function serverRefusal(status: number): AstraleError | undefined {
  const code = SERVER_REFUSALS[status]
  return code === undefined
    ? undefined
    : new AstraleError(code, `The Studio server refused the launch (exit ${status}).`)
}

/** The descriptor of the private channel to the server: its reports out, this process's end in. */
export const SERVER_CHANNEL_FD = 3

/**
 * What the server is told: the target or none, its port, the private channel, and under
 * `--embedded` the token's mode and the app's pipe on stdin. The server never outlives this
 * process (the channel), nor under `--embedded` the app (its pipe).
 */
export function serverArgs(plan: StudioLaunchPlan, port: number): string[] {
  return [
    ...(plan.target === null ? ['--no-project'] : [plan.target]),
    '--port',
    String(port),
    '--report',
    String(SERVER_CHANNEL_FD),
    ...(plan.embedded ? ['--embedded'] : []),
    ...(plan.stdinPiped ? ['--parent', 'stdin'] : []),
  ]
}

/**
 * The app of an embedded Studio is gone when the pipe it holds on stdin closes, or when this
 * process is handed to another parent. stdin is watched only when it is a pipe: a terminal or
 * `/dev/null` says nothing about the app.
 */
export function embeddedParentLink(stdinPiped: boolean): ParentLink {
  return eitherLink(stdinPiped ? stdinLink() : noParent, parentPidLink())
}

/** The server's reports, one JSON line each, as they arrive on `stream`. Anything else is skipped. */
export function readReports(stream: NodeJS.ReadableStream, heard: (report: ServerReport) => void) {
  let pending = ''
  stream.setEncoding?.('utf8')
  stream.on('data', (chunk: string | Buffer) => {
    pending += String(chunk)
    for (let at = pending.indexOf('\n'); at >= 0; at = pending.indexOf('\n')) {
      const line = pending.slice(0, at).trim()
      pending = pending.slice(at + 1)
      if (!line) continue
      try {
        heard(JSON.parse(line) as ServerReport)
      } catch {
        /* not a report */
      }
    }
    if (pending.length > STUDIO_EVENT_MAX_BYTES) pending = ''
  })
}

/** Something that writes this launch's events, one line each. */
export interface LaunchEvents {
  readonly launch: string
  emit(event: DistributiveOmit<StudioLaunchEvent, 'launch'>): void
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/**
 * The events of one launch, each a single line of at most `STUDIO_EVENT_MAX_BYTES`, written
 * synchronously so none is lost to an exit right after. A message too long is cut to fit.
 */
export function launchEvents(
  launch: string,
  write: (line: string) => void = (line) => writeSync(1, line),
): LaunchEvents {
  return {
    launch,
    emit(event) {
      const { event: kind, ...fields } = event
      const full = { event: kind, launch, ...fields } as StudioLaunchEvent
      let line = JSON.stringify(full)
      // only a message is long enough to pass the bound: it is cut, escapes and wide characters
      // counted, until the line fits
      if ('message' in full) {
        let message = full.message
        while (Buffer.byteLength(line) > STUDIO_EVENT_MAX_BYTES && message.length > 0) {
          const over = Buffer.byteLength(line) - STUDIO_EVENT_MAX_BYTES
          message = message.slice(0, Math.max(0, message.length - over - 1))
          line = JSON.stringify({ ...full, message: `${message}…` })
        }
      }
      write(`${line}\n`)
    },
  }
}

/** The first event: the contract this binary keeps. */
export function hello(events: LaunchEvents): void {
  events.emit({ event: 'hello', contract: STUDIO_CONTRACT, cli: pkg.version, pid: process.pid })
}

/** How the server is asked, carrying the token when one guards it. */
export const authHeaders = (token: string | undefined): Record<string, string> =>
  token === undefined ? {} : { authorization: `Bearer ${token}` }

/**
 * Check that the server at `base` is this launch's, with its token: same contract, same launch
 * generation, the process that reported the bind. Under a token, answers a one-use bootstrap for
 * the page. A server that does not answer so is a failed launch, never a ready one.
 */
export async function authenticate(input: {
  base: string
  token: string | undefined
  launch: string
  server: number
}): Promise<{ bootstrap?: string }> {
  const headers = authHeaders(input.token)
  const answer = await fetch(`${input.base}/api/launch`, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  })
  if (!answer.ok)
    throw new AstraleError(
      'STUDIO_START_FAILED',
      `The Studio server did not accept this launch's token (HTTP ${answer.status}).`,
    )
  const state = (await answer.json()) as LaunchState
  if (state.contract !== STUDIO_CONTRACT)
    throw new AstraleError(
      'STUDIO_CONTRACT_MISMATCH',
      `The Studio server keeps contract ${state.contract}; this CLI keeps ${STUDIO_CONTRACT}.`,
    )
  if (state.launch !== input.launch || state.pid !== input.server)
    throw new AstraleError(
      'STUDIO_START_FAILED',
      'The server answering on the reported port is not this launch’s.',
    )
  if (input.token === undefined) return {}
  const minted = await fetch(`${input.base}${SESSION_ROUTES.bootstrap}`, {
    method: 'POST',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  })
  if (!minted.ok)
    throw new AstraleError(
      'STUDIO_START_FAILED',
      `The Studio server gave no bootstrap (HTTP ${minted.status}).`,
    )
  return { bootstrap: ((await minted.json()) as StudioBootstrap).bootstrap }
}
