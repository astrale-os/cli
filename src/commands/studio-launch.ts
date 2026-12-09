/**
 * The embedding contract on the side of `astrale studio`: what a launch opens, which token guards
 * it, the launch generation, what the server is told, the events written to stdout, and the exit
 * status of each failure. The contract itself is written in Studio (astrale-os/studio), in
 * `shared/contracts/launch.ts` and its README ("Embedding"); the server keeps its half in
 * `server/launch/`.
 *
 * `--embedded` is read here once, into a plan; the command does what the plan says.
 */
import {
  eitherLink,
  launchProofText,
  noParent,
  parentPidLink,
  SESSION_ROUTES,
  STUDIO_CHALLENGE_HEADER,
  STUDIO_CONTRACT,
  STUDIO_EVENT_MAX_BYTES,
  STUDIO_EXIT,
  STUDIO_LAUNCH_BUDGET,
  STUDIO_LAUNCH_ENV,
  STUDIO_LAUNCH_PATTERN,
  STUDIO_TOKEN_MAX_LENGTH,
  STUDIO_TOKEN_MIN_LENGTH,
  STUDIO_TOKEN_PATTERN,
  STUDIO_TOKEN_WAIT_MS,
  serverReportOf,
  stdinLink,
  studioLinkPath,
  type LaunchProof,
  type LaunchState,
  type ParentLink,
  type ServerGrant,
  type ServerReport,
  type StudioLaunchEvent,
} from '@astrale-os/studio/launch'
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { fstatSync, writeSync } from 'node:fs'
import { resolve } from 'node:path'

import pkg from '../../package.json' with { type: 'json' }
import { AstraleError } from '../errors'
import { isMachine, type RawOutputOpts } from '../lib/terminal/output'

export interface StudioLaunchOpts extends RawOutputOpts {
  embedded?: boolean
  background?: boolean
  open?: boolean
  /** the place to link to, in words (`--at`) */
  at?: string
  dev?: boolean
  install?: boolean
}

/** What one `astrale studio` launches, decided before anything starts. */
export interface StudioLaunchPlan {
  /** the Project to open, as named on the command line (resolved); null opens none */
  readonly target: string | null
  /** shown by an app: a token guards it, the server answers its bound origin alone */
  readonly embedded: boolean
  /** the launch token, the first line the app wrote on stdin; only under `--embedded` */
  readonly token?: string
  /** this launch's generation, on every event */
  readonly launch: string
  /** stdout carries the events alone; everything else goes to stderr */
  readonly machine: boolean
  /** the app holds a pipe on stdin: the server inherits it and watches it too */
  readonly stdinPiped: boolean
  /** the path and query of the place `--at` names, after the Studio's URL; '' for none */
  readonly link: string
}

/**
 * The path and query `--at` names in the Studio (its `shared/contracts/address.ts`), '' with
 * none. Whether the Project holds what it names is the Studio's to say, once the page opens.
 */
export function studioLinkOf(at: string | undefined): string {
  if (at === undefined) return ''
  const link = studioLinkPath(at)
  if ('error' in link)
    throw new AstraleError(
      'INVALID_FLAG',
      `Invalid --at: ${link.error}.`,
      'Name project, <domain>, <domain>/<lens>, <domain>/<kind>/<name> (class, action, policy, view), or a Studio path.',
    )
  return link.path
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

/** Why `token` is no launch token, or undefined when it is one. */
export function tokenProblem(token: string): string | undefined {
  if (token.length < STUDIO_TOKEN_MIN_LENGTH)
    return `The launch token holds ${token.length} characters: one holds at least ${STUDIO_TOKEN_MIN_LENGTH}.`
  if (token.length > STUDIO_TOKEN_MAX_LENGTH)
    return `The launch token holds more than ${STUDIO_TOKEN_MAX_LENGTH} characters.`
  if (!STUDIO_TOKEN_PATTERN.test(token))
    return 'The launch token holds a character that is not printable ASCII, or a space.'
  return undefined
}

/**
 * The launch token as the app hands it: the first line on `stream`, ended by `\n` (a `\r` before
 * it is dropped), within `waitMs`. Nothing past the line is kept. Refused when the stream ends
 * first, when the line runs past the longest token, when the wait passes, or when `signal` stops
 * the launch meanwhile (then with the signal's reason).
 */
export function readLaunchToken(
  stream: NodeJS.ReadableStream,
  options: { waitMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const waitMs = options.waitMs ?? STUDIO_TOKEN_WAIT_MS
  const refuse = (message: string) =>
    new AstraleError(
      'STUDIO_TOKEN_MISSING',
      message,
      'An app writes the token and a newline on the stdin of astrale studio --embedded, and holds the pipe open.',
    )
  return new Promise<string>((resolve, reject) => {
    let pending = Buffer.alloc(0)
    const done = (settle: () => void) => {
      clearTimeout(timer)
      stream.off('data', take)
      stream.off('end', ended)
      stream.off('error', ended)
      options.signal?.removeEventListener('abort', aborted)
      stream.pause()
      pending = Buffer.alloc(0)
      settle()
    }
    const take = (chunk: string | Buffer) => {
      pending = Buffer.concat([pending, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
      const at = pending.indexOf(0x0a)
      if (at < 0) {
        if (pending.length > STUDIO_TOKEN_MAX_LENGTH + 1)
          done(() => reject(refuse('The first line on stdin runs past the longest launch token.')))
        return
      }
      const line = pending.subarray(0, at).toString('latin1').replace(/\r$/, '')
      const problem = tokenProblem(line)
      done(() => (problem ? reject(refuse(problem)) : resolve(line)))
    }
    const ended = () =>
      done(() => reject(refuse('stdin ended before the launch token’s line was written on it.')))
    const aborted = () => done(() => reject(options.signal!.reason))
    const timer = setTimeout(
      () => done(() => reject(refuse(`No launch token on stdin within ${waitMs} ms.`))),
      waitMs,
    )
    if (options.signal?.aborted) return aborted()
    options.signal?.addEventListener('abort', aborted, { once: true })
    stream.on('data', take)
    stream.once('end', ended)
    stream.once('error', ended)
    stream.resume()
  })
}

/**
 * The plan for a launch. Without a path, a terminal opens the current folder when it holds a
 * Project and none otherwise; an embedded launch opens none, since an app's working folder means
 * nothing to its reader. Under `--embedded` the token is read from stdin (`readToken`), once the
 * flags are known to go together.
 */
export async function planStudioLaunch(
  pathArg: string | undefined,
  opts: StudioLaunchOpts,
  options: {
    cwd: string
    launch: string
    stdinPiped: boolean
    readToken: () => Promise<string>
    holdsProject: (folder: string) => Promise<boolean>
  },
): Promise<StudioLaunchPlan> {
  const embedded = opts.embedded === true
  let token: string | undefined
  if (embedded) {
    const clash = opts.open
      ? ['--open', 'the app that starts the Studio shows it']
      : opts.at !== undefined
        ? ['--at', 'the app that starts the Studio loads the page it shows']
        : opts.background
          ? ['--background', 'the Studio ends with the app that starts it']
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
    token = await options.readToken()
  }
  const link = studioLinkOf(opts.at)

  const target =
    pathArg !== undefined
      ? resolve(options.cwd, pathArg)
      : !embedded && (await options.holdsProject(options.cwd))
        ? options.cwd
        : null
  return {
    target,
    embedded,
    ...(token !== undefined ? { token } : {}),
    launch: options.launch,
    machine: embedded || isMachine(opts),
    stdinPiped: embedded && options.stdinPiped,
    link,
  }
}

/** Whether `folder` holds a Project: a Domain the Studio would open. */
export async function holdsProject(folder: string): Promise<boolean> {
  const { resolveTarget } = await import('@astrale-os/studio/project')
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

/** A fresh key for the server to prove itself with: 32 random bytes, base64url. */
export const newProofKey = (): string => randomBytes(32).toString('base64url')

/** The grant line `astrale studio` writes first on the channel under `--embedded`. */
export const grantLine = (token: string, proofKey: string): string =>
  `${JSON.stringify({ grant: { token, proofKey } } satisfies ServerGrant)}\n`

/**
 * The server's reports, one JSON line each of at most `STUDIO_EVENT_MAX_BYTES`, as they arrive
 * on `stream`. A line that is not a report (`serverReportOf`), or that runs past the bound, breaks
 * the channel: `broken` hears why, once, and nothing more is read. A line is never repeated in
 * the reason: one may carry a bootstrap.
 */
export function readReports(
  stream: NodeJS.ReadableStream,
  heard: (report: ServerReport) => void,
  broken: (why: string) => void,
): void {
  let pending = Buffer.alloc(0)
  let line = 0
  let open = true
  const breakWith = (why: string) => {
    if (!open) return
    open = false
    pending = Buffer.alloc(0)
    stream.off('data', take)
    stream.resume() // drain: a server writing on is not blocked by a reader that stopped reading
    broken(why)
  }
  const take = (chunk: string | Buffer) => {
    pending = Buffer.concat([pending, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
    for (let at = pending.indexOf(0x0a); open && at >= 0; at = pending.indexOf(0x0a)) {
      const bytes = pending.subarray(0, at)
      pending = pending.subarray(at + 1)
      line++
      if (bytes.length > STUDIO_EVENT_MAX_BYTES)
        return breakWith(`report ${line} runs past ${STUDIO_EVENT_MAX_BYTES} bytes`)
      let value: unknown
      try {
        value = JSON.parse(bytes.toString('utf8'))
      } catch {
        return breakWith(`report ${line} is not JSON`)
      }
      const report = serverReportOf(value)
      if (report === undefined)
        return breakWith(`report ${line} is not a report the contract names`)
      heard(report)
    }
    if (open && pending.length > STUDIO_EVENT_MAX_BYTES)
      breakWith(`report ${line + 1} runs past ${STUDIO_EVENT_MAX_BYTES} bytes`)
  }
  stream.on('data', take)
}

/**
 * The order the channel keeps, checked report by report: `bound` first and once, by the process
 * `astrale studio` started (`pid`, when the server is that process); `indexing` after it;
 * `indexed` once, carrying a bootstrap exactly when a token guards the launch; `committed`,
 * `rendered`, `workspace` and `shown` once bound. `group` comes at any time. A server that
 * `reloads` (`--dev`, under `bun --watch`) starts over at each edit: its `bound` again begins the
 * order anew. Answers why a report breaks the order, or undefined.
 */
export function reportOrder(expected: {
  pid: number | undefined
  guarded: boolean
  reloads?: boolean
}): (report: ServerReport) => string | undefined {
  let bound = false
  let indexed = false
  return (report) => {
    if ('group' in report) return undefined
    if ('bound' in report) {
      if (bound && !expected.reloads) return 'the server reported its port twice'
      bound = true
      indexed = false
      if (expected.pid !== undefined && report.bound.pid !== expected.pid)
        return `the server reported the bind of process ${report.bound.pid}, not of ${expected.pid}, the one started`
      return undefined
    }
    if (!bound) return 'the server reported before it reported its port'
    if ('indexing' in report)
      return indexed ? 'the server reported indexing once indexed' : undefined
    if ('indexed' in report) {
      if (indexed) return 'the server reported the end of indexing twice'
      indexed = true
      if (expected.guarded !== (report.indexed.bootstrap !== undefined))
        return expected.guarded
          ? 'the server reported the end of indexing without the page’s bootstrap'
          : 'the server handed a bootstrap to a launch without a token'
      return undefined
    }
    // a page shown, another Project opened, or what a page shows: early ones (an app that loaded
    // a page, or opened a folder, with a bootstrap or the token of its own) are heard as well
    return undefined
  }
}

/** Something that writes this launch's events, one line each. */
export interface LaunchEvents {
  readonly launch: string
  emit(event: DistributiveOmit<StudioLaunchEvent, 'launch'>): void
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/**
 * The events of one launch, each a single line of at most `STUDIO_EVENT_MAX_BYTES`, written
 * synchronously so none is lost to an exit right after. A message too long is cut to fit; any
 * other event that would not fit is never written: `emit` throws `STUDIO_PROTOCOL` instead, and
 * the launch fails with an `error` that fits.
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
      // a message is cut, escapes and wide characters counted, until the line fits
      if ('message' in full) {
        let message = full.message
        while (Buffer.byteLength(line) > STUDIO_EVENT_MAX_BYTES && message.length > 0) {
          const over = Buffer.byteLength(line) - STUDIO_EVENT_MAX_BYTES
          message = message.slice(0, Math.max(0, message.length - over - 1))
          line = JSON.stringify({ ...full, message: `${message}…` })
        }
      }
      if (Buffer.byteLength(line) > STUDIO_EVENT_MAX_BYTES)
        throw new AstraleError(
          'STUDIO_PROTOCOL',
          `The ${kind} event would run past the ${STUDIO_EVENT_MAX_BYTES} bytes an event line may hold.`,
        )
      write(`${line}\n`)
    },
  }
}

/** The first event: the contract this binary keeps. */
export function hello(events: LaunchEvents): void {
  events.emit({
    event: 'hello',
    contract: STUDIO_CONTRACT,
    cli: pkg.version,
    pid: process.pid,
    budget: { ...STUDIO_LAUNCH_BUDGET },
  })
}

/** A proof as the server answered it, checked for shape: the proof, or undefined. */
export function launchProofOf(value: unknown): LaunchProof | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0
  if (
    typeof v.contract !== 'number' ||
    !(v.launch === null || typeof v.launch === 'string') ||
    !whole(v.pid) ||
    !whole(v.port) ||
    typeof v.indexed !== 'boolean' ||
    (v.auth !== 'token' && v.auth !== 'none') ||
    typeof v.proof !== 'string'
  )
    return undefined
  return {
    contract: v.contract,
    launch: v.launch,
    pid: v.pid,
    port: v.port,
    indexed: v.indexed,
    auth: v.auth,
    proof: v.proof,
  }
}

const notThisLaunch = (why: string) =>
  new AstraleError('STUDIO_START_FAILED', `The server answering on the reported port ${why}.`)

/**
 * Check that the server at `base` is the one this launch started, before `ready` says so: it
 * answers a fresh challenge with the HMAC, under the key handed on the private channel, of its
 * claims, and the claims are this launch's: the contract, the generation, the process and port it
 * reported, indexed, guarded by the token. The token never goes over HTTP: the proof needs none,
 * and the page's bootstrap came on the channel. Aborted with `signal`, its reason is thrown.
 */
export async function proveServer(input: {
  base: string
  launch: string
  bound: { port: number; pid: number }
  proofKey: string
  signal: AbortSignal
}): Promise<void> {
  const challenge = randomBytes(24).toString('base64url')
  const answer = await fetch(`${input.base}${SESSION_ROUTES.proof}`, {
    headers: { [STUDIO_CHALLENGE_HEADER]: challenge },
    redirect: 'error',
    signal: AbortSignal.any([input.signal, AbortSignal.timeout(5_000)]),
  })
  if (!answer.ok) throw notThisLaunch(`gave no proof of this launch (HTTP ${answer.status})`)
  const proof = launchProofOf(await answer.json().catch(() => undefined))
  if (proof === undefined) throw notThisLaunch('answered something that is not a proof')
  if (proof.contract !== STUDIO_CONTRACT)
    throw new AstraleError(
      'STUDIO_CONTRACT_MISMATCH',
      `The Studio server keeps contract ${proof.contract}; this CLI keeps ${STUDIO_CONTRACT}.`,
    )
  const { proof: given, ...claims } = proof
  const expected = createHmac('sha256', input.proofKey)
    .update(launchProofText(claims, challenge))
    .digest()
  const presented = Buffer.from(given, 'base64url')
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected))
    throw notThisLaunch('does not hold this launch’s key')
  if (
    claims.launch !== input.launch ||
    claims.pid !== input.bound.pid ||
    claims.port !== input.bound.port
  )
    throw notThisLaunch('is not this launch’s')
  if (!claims.indexed) throw notThisLaunch('says it is not indexed')
  if (claims.auth !== 'token') throw notThisLaunch('is not guarded by this launch’s token')
}

/**
 * Check, without a token, that the server at `base` is this launch's: same contract, same launch
 * generation, the process that reported the bind. Nothing guards a Studio without a token: this
 * tells a stale server from this one, and trusts every local process, as such a Studio does.
 */
export async function checkServer(input: {
  base: string
  launch: string
  server: number
  signal: AbortSignal
}): Promise<void> {
  const answer = await fetch(`${input.base}/api/launch`, {
    redirect: 'error',
    signal: AbortSignal.any([input.signal, AbortSignal.timeout(5_000)]),
  })
  if (!answer.ok) throw notThisLaunch(`did not answer its launch (HTTP ${answer.status})`)
  const state = (await answer.json()) as LaunchState
  if (state.contract !== STUDIO_CONTRACT)
    throw new AstraleError(
      'STUDIO_CONTRACT_MISMATCH',
      `The Studio server keeps contract ${state.contract}; this CLI keeps ${STUDIO_CONTRACT}.`,
    )
  if (state.launch !== input.launch || state.pid !== input.server)
    throw notThisLaunch('is not this launch’s')
}

/**
 * Why a launch stops, latched: the first reason asked for is the one it exits with; every ask is
 * heard (a second Ctrl-C forces what the first asked). `signal` aborts on the first, so whatever
 * the launch waits on (the token, the assets, the proof) gives up at once.
 */
export interface StopLatch {
  readonly status: number | undefined
  readonly signal: AbortSignal
  ask(status: number): void
  /** hear each ask from now on */
  each(heard: () => void): void
}

export function stopLatch(): StopLatch {
  let status: number | undefined
  const controller = new AbortController()
  const listeners: Array<() => void> = []
  return {
    get status() {
      return status
    },
    signal: controller.signal,
    ask(next) {
      status ??= next
      controller.abort(new AstraleError('STUDIO_STOPPED', 'The launch was stopped.'))
      for (const heard of Array.from(listeners)) heard()
    },
    each(heard) {
      listeners.push(heard)
    },
  }
}

/**
 * Whether `argv` (the process's own, from `node`/the binary on) launches an embedded Studio, so
 * that arguments Commander refuses are refused inside the contract too.
 */
export function launchesEmbedded(argv: readonly string[]): boolean {
  const args = argv.slice(2)
  return args.find((arg) => !arg.startsWith('-')) === 'studio' && args.includes('--embedded')
}

/**
 * Refuse arguments Commander could not read, under `--embedded`: `hello`, then the `error` that
 * says so, as any refusal. Answers the status to exit with.
 */
export function refuseEmbeddedArguments(
  message: string,
  env: NodeJS.ProcessEnv,
  write?: (line: string) => void,
): number {
  const events = launchEvents(launchGenerationOf(env).launch, write)
  hello(events)
  const said = message
    .replace(/^error:\s*/i, '')
    .split('\n')[0]!
    .trim()
  events.emit({
    event: 'error',
    code: 'INVALID_FLAG',
    message: said || 'The arguments could not be read.',
    exit: STUDIO_EXIT.usage,
  })
  return STUDIO_EXIT.usage
}
