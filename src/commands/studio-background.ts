/**
 * `astrale studio --background`: a Studio that outlives the command, for an agent or a script. The
 * command starts `astrale studio --detached` in a session of its own, its output in a file beside
 * its record, waits until it is ready, prints its URL and exits. A Project has one such Studio: the
 * command reuses the one already running for it, whether a terminal or another `--background`
 * started it, and starts no second one. Launches are taken one at a time, so two never race to
 * start a Studio for the same Project.
 */
import { STUDIO_LAUNCH_ENV, STUDIO_STOP_MS } from '@astrale-os/studio/launch'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type { StudioOpts } from './studio'

import { AstraleError } from '../errors'
import { openUrl } from '../lib/proc'
import { selfInvocation } from '../lib/self-invocation'
import { fatal } from '../lib/terminal/log'
import { output } from '../lib/terminal/output'
import { withFileLock } from '../state/files'
import { holdsProject, studioExitOf, studioLinkOf } from './studio-launch'
import {
  INDEXING_STALLED,
  logOf,
  projectOf,
  runningDir,
  runningStudios,
  studioRecordOf,
  urlOf,
  type StudioRecord,
} from './studio-running'

/** How long a background Studio may take to be ready, its dependencies installed included. */
const READY_WITHIN_MS = 10 * 60_000
/** A launch whose port another process took between the pick and the bind is tried again. */
const ATTEMPTS = 3
const POLL_MS = 100

export interface BackgroundDeps {
  readonly cwd: string
  /** the folder of the Studios' records */
  readonly dir?: string
  /** start `astrale studio <args>` detached, with `env`, its output written to the file `log` */
  readonly spawnStudio?: (args: string[], env: NodeJS.ProcessEnv, log: number) => ChildProcess
}

/** What `--background` prints: the Studio's URL, and with `--json` which one it is. */
export interface BackgroundStudio {
  readonly url: string
  /** the Project's folder; null for a Studio opened on none */
  readonly project: string | null
  /** the process that supervises it, which `astrale studio legacy stop` ends */
  readonly pid: number
  /** whether this command started it, rather than reusing the one that ran */
  readonly started: boolean
}

/**
 * The folder a command names as `astrale studio` opens it: `path`, else the current folder when it
 * holds a Project; null for none. `project` is the folder as records name it.
 */
export async function targetOf(
  pathArg: string | undefined,
  cwd: string,
): Promise<{ target: string | null; project: string | null }> {
  const target =
    pathArg !== undefined ? resolve(cwd, pathArg) : (await holdsProject(cwd)) ? cwd : null
  return { target, project: target === null ? null : projectOf(target) }
}

/**
 * `astrale studio --background`: print the URL of a ready Studio for the Project, or the link to
 * the place `--at` names in it (`--json`: `link` beside `url`), or fail.
 */
export async function startInBackground(
  pathArg: string | undefined,
  opts: StudioOpts,
  deps: BackgroundDeps,
): Promise<void> {
  try {
    const path = studioLinkOf(opts.at)
    const studio = await backgroundStudio(pathArg, opts, deps)
    const link = path ? `${studio.url}${path}` : undefined
    if (opts.json === true || opts.raw === true) {
      const { url, ...rest } = studio
      output({ url, ...(link === undefined ? {} : { link }), ...rest }, opts)
    } else process.stdout.write(`${link ?? studio.url}\n`)
    if (opts.open === true) openUrl(link ?? studio.url)
  } catch (e) {
    const error =
      e instanceof AstraleError
        ? e
        : new AstraleError('STUDIO_START_FAILED', e instanceof Error ? e.message : String(e))
    fatal(error, { ...opts, exitCode: studioExitOf(error) })
  }
}

export async function backgroundStudio(
  pathArg: string | undefined,
  opts: StudioOpts,
  deps: BackgroundDeps,
): Promise<BackgroundStudio> {
  const dir = deps.dir ?? runningDir()
  const { target, project } = await targetOf(pathArg, deps.cwd)
  const spawnStudio = deps.spawnStudio ?? detachedStudio(deps.cwd)
  for (let attempt = 1; ; attempt++) {
    const claim = await withFileLock(
      join(dir, 'background.lock'),
      async (): Promise<Claim> => {
        const running = await runningStudios(dir)
        // a Studio of the same page: `astrale studio` and `studio legacy` each reuse their own
        const same = running.filter(
          (r) =>
            r.project === project &&
            r.owner !== 'desktop' &&
            (r.ui === 'cloud') === (opts.ui === 'cloud'),
        )
        if (same.length > 0)
          return { reused: same.find((r) => r.state === 'ready') ?? same[same.length - 1]! }
        const beside = running.some((r) => r.owner === 'desktop' && r.project === project)
        return { started: await start(dir, target, opts, spawnStudio), beside }
      },
      { timeoutMs: 120_000 },
    )
    if ('reused' in claim) {
      if (claim.reused.state === 'error')
        throw new AstraleError(
          'STUDIO_START_FAILED',
          `The Studio running for this Project is in error: ${claim.reused.error ?? 'unknown'}.`,
          'Stop it with `astrale studio legacy stop`, then start it again.',
        )
      const record = await settled(dir, claim.reused, undefined)
      if (record === undefined)
        throw new AstraleError(
          'STUDIO_START_FAILED',
          'The Studio running for this Project stopped before it was ready.',
        )
      if (record.state === 'error')
        throw new AstraleError(
          'STUDIO_START_FAILED',
          `The Studio running for this Project is in error: ${record.error ?? 'unknown'}.`,
          'Stop it with `astrale studio legacy stop`, then start it again.',
        )
      return shown(record, false)
    }
    const { child, exited, record: first } = claim.started
    const record = await settled(dir, first, exited)
    if (record?.state === 'ready') {
      if (claim.beside)
        process.stderr.write(
          'The desktop app has its own Studio for this Project; started a browser one.\n',
        )
      return shown(record, true)
    }
    if (record !== undefined) {
      // up but not ready: the Studio this command started goes, and the command fails
      child.kill('SIGTERM')
      await within(exited, STUDIO_STOP_MS.supervisorMs + STUDIO_STOP_MS.childGraceMs)
      rmSync(logOf(dir, first.launch), { force: true })
      throw record.error === INDEXING_STALLED
        ? new AstraleError(
            'STUDIO_TIMEOUT',
            'The Domain Studio stopped indexing the Project before it was done.',
          )
        : new AstraleError('STUDIO_START_FAILED', `The Domain Studio failed: ${record.error}.`)
    }
    const failure = failureOf(dir, first.launch, await exited)
    if (failure.code === 'STUDIO_PORT_BUSY' && opts.port === undefined && attempt < ATTEMPTS)
      continue
    throw failure
  }
}

type Claim =
  | { reused: StudioRecord }
  | {
      started: { child: ChildProcess; exited: Promise<number>; record: StudioRecord }
      /** the desktop app runs a Studio of its own for the Project */
      beside: boolean
    }

const shown = (record: StudioRecord, started: boolean): BackgroundStudio => ({
  url: urlOf(record)!,
  project: record.project,
  pid: record.pid,
  started,
})

/** `astrale studio`, run again detached: in a session of its own, so it outlives this one. */
const detachedStudio =
  (cwd: string) =>
  (args: string[], env: NodeJS.ProcessEnv, log: number): ChildProcess => {
    const invocation = selfInvocation(['studio', ...args])
    return spawn(invocation.file, invocation.args, {
      cwd,
      detached: true,
      env,
      stdio: ['ignore', log, log],
      windowsHide: true,
    })
  }

/**
 * Start a detached Studio and wait for its record: the command holds the launch until the Studio
 * can be found, so a second command reuses it.
 */
async function start(
  dir: string,
  target: string | null,
  opts: StudioOpts,
  spawnStudio: NonNullable<BackgroundDeps['spawnStudio']>,
): Promise<{ child: ChildProcess; exited: Promise<number>; record: StudioRecord }> {
  const launch = randomUUID()
  mkdirSync(dir, { recursive: true })
  const log = openSync(logOf(dir, launch), 'a', 0o600)
  let child: ChildProcess
  try {
    child = spawnStudio(
      [
        // the page it serves: `astrale studio` the cloud Studio's, `astrale studio legacy` the local's
        ...(opts.ui === 'cloud' ? [] : ['legacy']),
        ...(target !== null ? [target] : []),
        '--detached',
        ...(opts.port !== undefined ? ['--port', opts.port] : []),
        ...(opts.dev === true ? ['--dev'] : []),
        ...(opts.harness !== undefined ? ['--harness', opts.harness] : []),
        ...(opts.install === true ? ['--install'] : []),
        '--json',
      ],
      { ...process.env, [STUDIO_LAUNCH_ENV]: launch },
      log,
    )
  } finally {
    closeSync(log)
  }
  child.unref()
  const exited = new Promise<number>((settle) => {
    child.once('exit', (code, signal) => settle(code ?? (signal === 'SIGKILL' ? 137 : 143)))
    child.once('error', () => settle(1))
  })
  const pid = child.pid
  let over = false
  void exited.then(() => (over = true))
  const deadline = Date.now() + 60_000
  while (!over && pid !== undefined && Date.now() < deadline) {
    const record = recordAt(dir, pid)
    if (record?.launch === launch) return { child, exited, record }
    await within(exited, POLL_MS)
  }
  if (!over) child.kill('SIGTERM')
  throw failureOf(dir, launch, await exited)
}

/** The record of supervisor `pid`, as written: no check that it still runs. */
function recordAt(dir: string, pid: number): StudioRecord | undefined {
  try {
    return studioRecordOf(JSON.parse(readFileSync(join(dir, `${pid}.json`), 'utf8')))
  } catch {
    return undefined
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * The Studio once it is ready or in error; undefined once it is gone (its supervisor exited, or
 * `exited` settled), or still not ready past the deadline.
 */
async function settled(
  dir: string,
  record: StudioRecord,
  exited: Promise<number> | undefined,
): Promise<StudioRecord | undefined> {
  let over = false
  void exited?.then(() => (over = true))
  const deadline = Date.now() + READY_WITHIN_MS
  for (;;) {
    const now = recordAt(dir, record.pid)
    if (now === undefined || now.launch !== record.launch || !alive(record.pid)) return undefined
    if (now.state === 'ready' || now.state === 'error') return now
    if (over) return undefined
    if (Date.now() > deadline)
      throw new AstraleError(
        'STUDIO_TIMEOUT',
        `The Domain Studio is still ${now.state} after ${READY_WITHIN_MS / 60_000} minutes.`,
        'See where it is with `astrale studio legacy status`.',
      )
    await within(exited, POLL_MS)
  }
}

/**
 * Why a background Studio ended before it was ready: the failure it wrote last, as every command
 * writes one under machine output, else its exit status and where its output is.
 */
function failureOf(dir: string, launch: string, code: number): AstraleError {
  const log = logOf(dir, launch)
  let text = ''
  try {
    text = readFileSync(log, 'utf8')
  } catch {
    // no output
  }
  for (const line of text.split('\n').reverse()) {
    let said: unknown
    try {
      said = JSON.parse(line)
    } catch {
      continue
    }
    const { error, message, hint } = (said ?? {}) as Record<string, unknown>
    if (typeof error !== 'string' || typeof message !== 'string' || message.trim() === '') continue
    rmSync(log, { force: true })
    return new AstraleError(error, message, typeof hint === 'string' ? hint : undefined)
  }
  return new AstraleError(
    'STUDIO_START_FAILED',
    `The Domain Studio stopped before it was ready (exit ${code}).`,
    `Its output is in ${log}.`,
  )
}

/** `promise` settled, or `ms` passed, whichever is first. */
async function within(promise: Promise<unknown> | undefined, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const passed = new Promise<void>((settle) => (timer = setTimeout(settle, ms)))
  await Promise.race(promise === undefined ? [passed] : [promise, passed]).finally(() =>
    clearTimeout(timer),
  )
}
