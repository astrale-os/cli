/**
 * The Studios running on this machine, as the `astrale studio` processes that supervise them
 * record them: one file per supervisor, `<pid>.json` in the CLI home's `studio/running`. Only its
 * own supervisor writes a record, always whole (a temporary file renamed over it), and removes it
 * on exit. A supervisor killed outright leaves its record behind: the next read drops it, once
 * its pid is gone or names a process started after the record was written.
 */
import {
  studioShownOf,
  type LaunchState,
  type ServerReport,
  type StudioShown,
} from '@astrale-os/studio/launch'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { atomicWriteSync } from '../state/files'
import { paths } from '../state/paths'

/** Who started a Studio: `astrale studio` in a terminal, `--background`, or the desktop app. */
export type StudioOwner = 'terminal' | 'agent' | 'desktop'

/** How far a Studio is: started, bound and indexing the Project, ready, or failed. */
export type StudioState = 'starting' | 'indexing' | 'ready' | 'error'

export interface StudioRecord {
  readonly version: 1
  /** the supervisor: the `astrale studio` process, which owns the record */
  readonly pid: number
  readonly owner: StudioOwner
  /** the launch generation its server answers on `/api/launch` */
  readonly launch: string
  readonly startedAt: string
  /** the folder of the Project open, as `projectOf` names it; null while none is */
  readonly project: string | null
  readonly state: StudioState
  /** why, in a few words, when `state` is `error` */
  readonly error?: string
  /** the port its server binds; known before the bind, except in the desktop app */
  readonly port?: number
  /** its server's process, once bound */
  readonly server?: number
  /** what its page last active shows, while a page says */
  readonly shown?: StudioShown
  /** the cloud Studio's page (`astrale studio`); absent, the local Studio's (`studio legacy`) */
  readonly ui?: 'cloud'
}

/** Why a Studio that stays up is not ready: its index went quiet past the launch budget. */
export const INDEXING_STALLED = 'indexing stalled'

/** The folder that holds the records: the CLI home's `studio/running`. */
export const runningDir = (): string => join(paths.home, 'studio', 'running')

/** Where a background Studio of launch `launch` writes its output. */
export const logOf = (dir: string, launch: string): string => join(dir, `${launch}.log`)

/**
 * The folder a Studio opens for `target`, as records name it: a config file's directory, else the
 * folder itself, resolved through symlinks when it exists.
 */
export function projectOf(target: string): string {
  const folder =
    basename(target) === 'astrale.config.ts' ? dirname(resolve(target)) : resolve(target)
  try {
    return realpathSync(folder)
  } catch {
    return folder
  }
}

/** The record a running supervisor keeps of its Studio, written whole at each change. */
export interface StudioRecordHandle {
  readonly current: StudioRecord
  /** the port picked before the server starts */
  port(port: number): void
  /** a report from the server's channel: its bind, each Project it opens, and what its page shows */
  heard(report: ServerReport): void
  ready(): void
  /** up, but not ready: `why` in a few words */
  failed(why: string): void
  /** the record goes when the supervisor does: on exit, or now */
  remove(): void
}

/**
 * Keep this process's record of the Studio it supervises, from now until it exits. A record that
 * cannot be written leaves the Studio as it is: status does not list it.
 */
export function recordStudio(
  input: { owner: StudioOwner; launch: string; project: string | null; ui?: 'cloud' | 'legacy' },
  dir = runningDir(),
): StudioRecordHandle {
  const file = join(dir, `${process.pid}.json`)
  let record: StudioRecord = {
    version: 1,
    pid: process.pid,
    owner: input.owner,
    launch: input.launch,
    startedAt: new Date().toISOString(),
    project: input.project === null ? null : projectOf(input.project),
    state: 'starting',
    ...(input.ui === 'cloud' ? { ui: 'cloud' as const } : {}),
  }
  let removed = false
  const write = (next: StudioRecord) => {
    record = next
    if (removed) return
    try {
      atomicWriteSync(file, `${JSON.stringify(record, null, 2)}\n`)
    } catch {
      // unlisted, the Studio runs as it would
    }
  }
  const remove = () => {
    if (removed) return
    removed = true
    process.off('exit', remove)
    rmSync(file, { force: true })
  }
  process.on('exit', remove)
  write(record)
  return {
    get current() {
      return record
    },
    port: (port) => write({ ...record, port }),
    heard(report) {
      if ('bound' in report)
        write({
          ...record,
          port: report.bound.port,
          server: report.bound.pid,
          state: record.state === 'starting' ? 'indexing' : record.state,
        })
      else if ('workspace' in report)
        write({ ...record, project: projectOf(report.workspace.root) })
      else if ('shown' in report) {
        const { shown: _, ...rest } = record
        write(report.shown === null ? rest : { ...rest, shown: report.shown })
      }
    },
    ready() {
      const { error: _, ...rest } = record
      write({ ...rest, state: 'ready' })
    },
    failed: (why) => write({ ...record, state: 'error', error: why }),
    remove,
  }
}

const OWNERS: readonly unknown[] = ['terminal', 'agent', 'desktop'] satisfies StudioOwner[]
const STATES: readonly unknown[] = [
  'starting',
  'indexing',
  'ready',
  'error',
] satisfies StudioState[]

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0

/** A record as read, checked: the record, or undefined when the value is not one. */
export function studioRecordOf(value: unknown): StudioRecord | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const r = value as Record<string, unknown>
  const valid =
    r.version === 1 &&
    positive(r.pid) &&
    OWNERS.includes(r.owner) &&
    STATES.includes(r.state) &&
    typeof r.launch === 'string' &&
    typeof r.startedAt === 'string' &&
    !Number.isNaN(Date.parse(r.startedAt)) &&
    (r.project === null || typeof r.project === 'string') &&
    (r.port === undefined || positive(r.port)) &&
    (r.server === undefined || positive(r.server)) &&
    (r.error === undefined || typeof r.error === 'string') &&
    (r.shown === undefined || studioShownOf(r.shown) !== undefined) &&
    (r.ui === undefined || r.ui === 'cloud')
  return valid ? (value as StudioRecord) : undefined
}

/**
 * Whether the process that wrote `record` still runs: its pid is alive (one this user may not
 * signal is too), and did not start after the record was written, as a reused pid would. Where
 * `ps` cannot say when a process started, a live pid is taken as the writer.
 */
export function writerRuns(record: StudioRecord, now = Date.now()): boolean {
  try {
    process.kill(record.pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  const elapsed = elapsedSeconds(record.pid)
  if (elapsed === undefined) return true
  // `ps` counts whole seconds down, so the start it gives is at most a second late
  return now - elapsed * 1000 - Date.parse(record.startedAt) <= 3_000
}

/** How long the process has run, in whole seconds, as `ps -o etime` says: `[[dd-]hh:]mm:ss`. */
function elapsedSeconds(pid: number): number | undefined {
  if (process.platform === 'win32') return undefined
  const ps = spawnSync('ps', ['-o', 'etime=', '-p', String(pid)], {
    encoding: 'utf8',
    timeout: 2_000,
  })
  const match = /^\s*(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s*$/.exec(ps.stdout ?? '')
  if (ps.status !== 0 || !match) return undefined
  const [, days = '0', hours = '0', minutes, seconds] = match
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes!)) * 60 + Number(seconds!)
}

/** Remove a record its writer left, and the output of its launch with it. */
export function forget(dir: string, record: StudioRecord): void {
  rmSync(join(dir, `${record.pid}.json`), { force: true })
  rmSync(logOf(dir, record.launch), { force: true })
}

/**
 * The records of the Studios whose supervisor runs, oldest first. A record its writer left is
 * removed; a file that holds no record (another version's) is left as it is.
 */
export function readRecords(dir = runningDir()): StudioRecord[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const records: StudioRecord[] = []
  for (const name of names) {
    const pid = /^(\d+)\.json$/.exec(name)?.[1]
    if (pid === undefined) continue
    let record: StudioRecord | undefined
    try {
      record = studioRecordOf(JSON.parse(readFileSync(join(dir, name), 'utf8')))
    } catch {
      continue
    }
    if (record === undefined || record.pid !== Number(pid)) continue
    if (writerRuns(record)) records.push(record)
    else forget(dir, record)
  }
  return records.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.pid - b.pid)
}

/** The URL a Studio opens at in a browser: none for the desktop app's, nor before its port. */
export function urlOf(record: StudioRecord): string | null {
  return record.owner === 'desktop' || record.port === undefined
    ? null
    : `http://localhost:${record.port}`
}

/**
 * The records of the Studios that run, each checked against its server where one can be asked:
 * a bound Studio whose port does not answer its launch reads as an error. The desktop app's
 * answers no one but the app, and a Studio still starting has no server yet.
 */
export async function runningStudios(dir = runningDir()): Promise<StudioRecord[]> {
  return Promise.all(
    readRecords(dir).map(async (record): Promise<StudioRecord> => {
      if (record.owner === 'desktop' || record.state === 'starting' || record.port === undefined)
        return record
      const answer = await launchAt(record.port)
      return answer === 'busy' || (answer !== 'silent' && answer.launch === record.launch)
        ? record
        : { ...record, state: 'error', error: 'not answering' }
    }),
  )
}

/**
 * What answers `/api/launch` on a loopback port: the launch generation of the Studio there (null
 * for a server that is no Studio) and its work under way; `busy` when the server holds the request
 * past the timeout (a long index); `silent` when nothing listens.
 */
export async function launchAt(
  port: number,
  timeoutMs = 1_500,
): Promise<Pick<LaunchState, 'launch' | 'work'> | 'busy' | 'silent'> {
  let answer: Response
  try {
    answer = await fetch(`http://127.0.0.1:${port}/api/launch`, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    return (error as Error).name === 'TimeoutError' ? 'busy' : 'silent'
  }
  const state: unknown = answer.ok ? await answer.json().catch(() => undefined) : undefined
  const { launch, work } = (state ?? {}) as Partial<LaunchState>
  return typeof launch === 'string'
    ? { launch, work: Array.isArray(work) ? work : [] }
    : { launch: null, work: [] }
}
