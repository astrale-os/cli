/**
 * Keeping the open Project's git repositories current with their remote's default branch, by
 * itself, in the background; and, when the person asks, switching one's branch or having the agent
 * bring one current.
 *
 * The Project's repositories are the working trees that hold its Domains, and its folder's own,
 * each at or below the Project's folder: a repository the folder only sits in is never touched.
 *
 * Each is fetched when the Project opens, when a page regains focus, and every few minutes. A
 * fetch that fails (offline, a credential refused) says nothing and is tried again later, each
 * time later; failing for long, the repository reads as offline. One on its default branch, with
 * no change of its own and no commit of its own, is fast-forwarded to what was fetched when
 * "Keep up to date" is on and no agent turn, Publish, opening or install is under way, and the
 * Domains whose files moved are read again. Anything else is left exactly as it is: each
 * repository says its branch and how it stands (`RepositoryState`) and, where keeping it current
 * takes the person, what it takes (`RepositoryNeed`).
 *
 * A switch runs on a clean tree, never forced, and never under work that holds a fast-forward off.
 * Resolve with agent starts one agent turn of the Studio's own (`resolution.ts`) under the same
 * rule; whether the turn brought the branch current is read from the repository once it ends.
 *
 * One repository is worked on by one round, switch or reading at a time, and never while another
 * git holds it.
 */
import { basename, relative, resolve, sep } from 'node:path'

import type {
  ProjectRepositories,
  RepositoryBranches,
  RepositoryChecks,
  RepositoryNeed,
  RepositoryRefusal,
  RepositoryResolution,
  RepositoryState,
  RepositoryStanding,
} from '../../../shared/contracts/repositories'
import type { StudioEvent } from '../../../shared/contracts/runtime'
import type { DomainHandle } from '../../domain/registry'

import { errorMessage } from '../../../shared/error-message'
import { captureProcess, type ChildRunner } from '../../process'
import { gitTop } from '../git'
import {
  changedFiles,
  fastForward,
  fastForwardable,
  fetchRepository,
  gitDirsOf,
  holds,
  listBranches,
  readRepository,
  switchBranch,
  type RepositoryRead,
} from './repository'
import { checksOf, resolutionInstruction, resolutionTitle } from './resolution'

/** How often a repository is fetched while its fetches succeed. */
export const FETCH_EVERY_MS = 5 * 60_000
/** How often the repositories are looked at: a fetch that is due, a change of their own. */
const LOOK_EVERY_MS = 60_000
/** A focus fetches again only what was not fetched this recently. */
const FOCUS_GAP_MS = 60_000
/** The first retry after a failed fetch; each next one waits twice as long, up to the last. */
const RETRY_FIRST_MS = 60_000
const RETRY_LAST_MS = 30 * 60_000
/** Failing this long, and this many times, a repository reads as offline. */
export const OFFLINE_AFTER_MS = 30 * 60_000
const OFFLINE_FAILURES = 3
/** How many of the files a resolution changed are named; the rest are counted. */
const FILES_NAMED = 8

/** Why a round runs: it decides what is fetched. */
export type Occasion = 'open' | 'look' | 'focus' | 'update'

/** Work under way that holds a fast-forward, a switch and Resolve with agent off. */
export type HeldBy = 'agent-turn' | 'publish' | 'opening' | 'install'

/** An agent turn the Studio started: its chat, and its end. */
export interface StartedTurn {
  readonly chatId: string
  /** settles once the turn ended, however it ended, with its last message */
  readonly ended: Promise<{ readonly finalText: string }>
}

/** What a keeper works with: the open Project, and the Studio around it. */
export interface KeeperContext {
  readonly root: string
  /** the Project's Domains, as registered now */
  readonly domains: () => readonly DomainHandle[]
  /** "Keep up to date", as saved now */
  readonly keepUpToDate: () => boolean
  /** the work under way in this repository that holds a fast-forward off; none when none is */
  readonly holdsOff: (top: string) => HeldBy | undefined
  /** a fast-forward moved these Domains' files (none, maybe), and maybe added or removed some */
  readonly reread: (domainIds: readonly string[]) => void
  readonly notify: (event: StudioEvent) => void
  /** start the Studio's agent turn in a chat of its own; refused with the reason it was */
  readonly startTurn: (task: {
    readonly title: string
    readonly message: string
  }) => Promise<StartedTurn | { readonly error: string }>
  readonly now?: () => number
  readonly run?: ChildRunner
}

/** What a switch, or Resolve with agent, answers: done, or why not. */
export type KeeperAnswer =
  | { readonly ok: true }
  | { readonly ok: false; readonly refusal: RepositoryRefusal | 'agent'; readonly error?: string }

export interface Keeper {
  /** Every repository of the Project, as last read. */
  standing(): ProjectRepositories
  /** One round: each repository read, fetched when `occasion` makes it due, kept current. */
  sync(occasion: Occasion): Promise<void>
  /** Fast-forward every repository a fast-forward brings current, "Keep up to date" or not. */
  update(): Promise<void>
  /** The branches of the repository named so; none when the Project holds none so named. */
  branches(name: string): Promise<RepositoryBranches | undefined>
  /** Switch the repository named so to `branch`, on a clean tree. */
  switchTo(name: string, branch: string): Promise<KeeperAnswer>
  /** Have the agent bring the repository named so current: its turn starts, and is followed. */
  resolve(name: string): Promise<KeeperAnswer>
  /** No round starts, and no fast-forward; answers once the one under way ends. */
  stop(): Promise<void>
}

/** The agent's work on one repository, as the keeper follows it. */
interface Resolving {
  readonly chatId: string
  readonly status: RepositoryResolution['status']
  /** `HEAD` when the turn started; once it ended, the `HEAD` it ended at */
  readonly head: string | null
  /** the commit of the default branch the turn was to bring in */
  readonly target: string
  readonly files?: readonly string[]
  readonly fileCount?: number
  readonly checks?: RepositoryChecks
}

/** One repository, as the keeper follows it. */
interface Kept {
  readonly top: string
  readonly name: string
  read?: RepositoryRead
  /** the round, switch or reading working on it */
  running?: Promise<void>
  fetchedAt?: number
  nextFetchAt: number
  failures: number
  failingSince?: number
  /** the remote commit a fast-forward to was refused: git found a file of the person's in the way */
  refused?: string
  /** a Resolve with agent is starting its turn */
  starting?: boolean
  resolution?: Resolving
}

const inside = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep)

/**
 * The Project's repositories: its folder's own, and each working tree that holds one of its
 * Domains, at or below its folder.
 */
export function repositoriesOf(root: string, domains: readonly { root: string }[]): string[] {
  const project = resolve(root)
  const tops = new Set<string>()
  if (gitDirsOf(project)) tops.add(project)
  for (const domain of domains) {
    const top = gitTop(domain.root)
    if (top !== undefined && inside(resolve(top), project)) tops.add(resolve(top))
  }
  return [...tops].sort()
}

/** What one repository needs of the person, from its last reading. */
export function needOf(
  read: RepositoryRead | undefined,
  context: { keepUpToDate: boolean; refused?: string | undefined; offline: boolean },
): RepositoryNeed | undefined {
  return (read && localNeed(read, context)) ?? (context.offline ? 'offline' : undefined)
}

function localNeed(
  read: RepositoryRead,
  { keepUpToDate, refused }: { keepUpToDate: boolean; refused?: string | undefined },
): RepositoryNeed | undefined {
  // the default branch did not move past `HEAD`: nothing to take
  if (read.head === null || read.upstream === null || read.behind === 0) return undefined
  if (read.branch === null || read.branch !== read.defaultBranch) return 'other-branch'
  if (read.ahead > 0) return 'diverged'
  if (read.changed || refused === read.upstream) return 'local-changes'
  return keepUpToDate ? undefined : 'behind'
}

/**
 * How one repository stands against its remote's default branch, from its last reading: none
 * while there is nothing to stand against (no remote, nothing fetched, no commit) and nothing of
 * its own changed.
 */
export function stateOf(
  read: RepositoryRead | undefined,
  context: { refused?: string | undefined; offline: boolean },
): RepositoryState | undefined {
  const compared = read !== undefined && read.head !== null && read.upstream !== null
  if (compared && read.ahead > 0 && read.behind > 0) return 'diverged'
  if (read?.changed || (compared && read.behind > 0 && context.refused === read.upstream))
    return 'local-changes'
  if (compared && read.behind > 0) return 'behind'
  if (context.offline) return 'offline'
  return compared ? 'current' : undefined
}

/**
 * Whether a merge, which the agent can make, would bring the repository current: its branch is
 * behind the default one and a fast-forward does not take it there (another branch, commits or
 * changes of its own, or a fast-forward git refused).
 */
export function resolvableOf(read: RepositoryRead, refused?: string): boolean {
  if (read.head === null || read.upstream === null || read.branch === null) return false
  if (read.behind === 0) return false
  return !fastForwardable(read) || refused === read.upstream
}

/** How long after `failures` failed fetches in a row the next is tried. */
export function retryAfter(failures: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1), RETRY_LAST_MS)
}

const refusal = (why: RepositoryRefusal | 'agent', error?: string): KeeperAnswer => ({
  ok: false,
  refusal: why,
  ...(error === undefined ? {} : { error }),
})

export function createKeeper(context: KeeperContext): Keeper {
  const now = context.now ?? Date.now
  const run = context.run ?? captureProcess
  const kept = new Map<string, Kept>()
  let stopped = false
  let said = ''
  /** the fast-forwards and switches under way: a stop waits for them, never for a fetch */
  const moving = new Set<Promise<unknown>>()

  /** The repositories as the registry stands now: new ones followed, gone ones forgotten. */
  const follow = (): Kept[] => {
    const tops = repositoriesOf(context.root, context.domains())
    for (const top of kept.keys()) if (!tops.includes(top)) kept.delete(top)
    return tops.map((top) => {
      const known = kept.get(top)
      if (known) return known
      const name = relative(resolve(context.root), top) || basename(top)
      const fresh: Kept = { top, name, nextFetchAt: 0, failures: 0 }
      kept.set(top, fresh)
      return fresh
    })
  }

  const named = (name: string): Kept | undefined => follow().find((one) => one.name === name)

  /** Take a reading of `one`; what the agent last made of it goes once `HEAD` moved past it. */
  const remember = (one: Kept, read: RepositoryRead | null): RepositoryRead | undefined => {
    if (!read) return one.read
    one.read = read
    const resolution = one.resolution
    if (resolution && resolution.status !== 'running' && resolution.head !== read.head)
      one.resolution = undefined
    return read
  }

  const offline = (one: Kept): boolean =>
    one.failingSince !== undefined &&
    one.failures >= OFFLINE_FAILURES &&
    now() - one.failingSince >= OFFLINE_AFTER_MS

  const resolutionOf = (one: Kept): RepositoryResolution | undefined => {
    const resolution = one.resolution
    if (!resolution) return undefined
    const { chatId, status, files, fileCount, checks } = resolution
    return {
      status,
      chatId,
      ...(fileCount === undefined ? {} : { fileCount }),
      ...(files === undefined ? {} : { files }),
      ...(checks === undefined ? {} : { checks }),
      ...(status === 'resolved' ? { pushed: one.read?.unpushed === 0 } : {}),
    }
  }

  const standingOf = (one: Kept, keepUpToDate: boolean): RepositoryStanding => {
    const read = one.read
    const lost = offline(one)
    const need = needOf(read, { keepUpToDate, refused: one.refused, offline: lost })
    const state = stateOf(read, { refused: one.refused, offline: lost })
    const busy = one.starting === true || one.resolution?.status === 'running'
    const resolution = resolutionOf(one)
    return {
      name: one.name,
      ...(read?.branch ? { branch: read.branch } : {}),
      ...(state === undefined ? {} : { state }),
      ...(read && read.upstream !== null && read.behind > 0 ? { behind: read.behind } : {}),
      ...(read && read.upstream !== null && read.ahead > 0 ? { ahead: read.ahead } : {}),
      ...(need === undefined ? {} : { need }),
      ...(read && !busy && resolvableOf(read, one.refused) ? { resolvable: true } : {}),
      ...(resolution === undefined ? {} : { resolution }),
    }
  }

  const standing = (): ProjectRepositories => {
    const keepUpToDate = context.keepUpToDate()
    return {
      keepUpToDate,
      repositories: [...kept.values()].map((one) => standingOf(one, keepUpToDate)),
    }
  }

  /** Say the repositories stand otherwise, and which Domains' code moved; once per change. */
  const tell = (moved: readonly string[] = [], always = false): void => {
    const told = JSON.stringify(standing())
    if (!always && moved.length === 0 && told === said) return
    said = told
    context.notify({ type: 'repositories', ...(moved.length > 0 ? { updated: [...moved] } : {}) })
  }

  /** Whether `occasion` makes a fetch of `one` due now. */
  const fetchDue = (one: Kept, occasion: Occasion): boolean => {
    if (occasion === 'update') return false
    if (occasion === 'focus')
      return one.fetchedAt === undefined || now() - one.fetchedAt >= FOCUS_GAP_MS
    return now() >= one.nextFetchAt
  }

  const fetch = async (one: Kept, remote: string): Promise<void> => {
    const fetched = await fetchRepository(one.top, remote, run)
    const at = now()
    one.fetchedAt = at
    if (fetched) {
      one.failures = 0
      one.failingSince = undefined
      one.nextFetchAt = at + FETCH_EVERY_MS
    } else {
      one.failures += 1
      one.failingSince ??= at
      one.nextFetchAt = at + retryAfter(one.failures)
    }
  }

  /** The Domains `top` holds that have a file among `files`; every one it holds when unknown. */
  const domainsMoved = (top: string, files: readonly string[] | null): string[] =>
    context
      .domains()
      .filter((domain) => {
        const root = resolve(domain.root)
        // a Domain in a repository of its own below `top` is that one's
        if (resolve(gitTop(root) ?? root) !== top) return false
        return files === null || files.some((file) => inside(resolve(top, file), root))
      })
      .map((domain) => domain.id)

  /** What moved between two commits of `one`: the Domains whose files did; none when none did. */
  const movedBetween = async (
    one: Kept,
    from: string | null,
    to: string | null,
  ): Promise<string[]> => {
    if (from === to) return []
    const files = from && to ? await changedFiles(one.top, from, to, run) : null
    return domainsMoved(one.top, files)
  }

  /** A fast-forward or a switch: a stop waits for it to end. */
  const moves = <T>(work: Promise<T>): Promise<T> => {
    moving.add(work)
    return work.finally(() => moving.delete(work))
  }

  /** What holds a fast-forward, a switch or the agent off `one` now; none when nothing does. */
  const heldOff = (one: Kept): RepositoryRefusal | undefined =>
    context.holdsOff(one.top) ??
    (one.starting || one.resolution?.status === 'running' ? 'agent-turn' : undefined)

  /** One repository's round: the Domains a fast-forward moved, or none when none ran. */
  const keepOne = async (one: Kept, occasion: Occasion): Promise<string[] | undefined> => {
    let read = remember(one, await readRepository(one.top, run))
    // another git holds it, or it is no repository any more: what was known stands
    if (!read) return undefined
    const fetched = read.remote !== null && fetchDue(one, occasion)
    if (fetched) {
      await fetch(one, read.remote!)
      if (stopped) return undefined
      read = remember(one, await readRepository(one.top, run)) ?? read
    }
    const wanted =
      occasion === 'update'
        ? needOf(read, { keepUpToDate: false, offline: false }) === 'behind'
        : context.keepUpToDate() && fastForwardable(read)
    // a refusal stands until the remote moves, or a fetch, a focus or an Update tries again
    const retry = fetched || occasion !== 'look' || one.refused !== read.upstream
    if (!wanted || !retry || stopped || heldOff(one)) return undefined
    const moved = await moves(fastForward(read, run))
    if (moved.status === 'refused') {
      // read again: what refused it may be a change of the person's, said as such
      const again = await readRepository(one.top, run)
      remember(one, again)
      if (again && fastForwardable(again) && again.upstream === read.upstream)
        one.refused = read.upstream ?? undefined
      return undefined
    }
    one.refused = undefined
    remember(one, await readRepository(one.top, run))
    return movedBetween(one, moved.from, moved.to)
  }

  /**
   * `work` on `one` once nothing else is on it, and nothing else on it until it ends. Answers
   * what it answered; nothing once the keeper stopped, or when it failed.
   */
  const serially = async <T>(one: Kept, work: () => Promise<T>): Promise<T | undefined> => {
    while (one.running) await one.running
    if (stopped) return undefined
    let answer: T | undefined
    const running = work()
      .then((value) => {
        answer = value
      })
      .catch((error: unknown) => {
        console.error(`  Domain Studio — keeping ${one.top} current failed:`, error)
      })
      .finally(() => {
        if (one.running === running) one.running = undefined
      })
    one.running = running
    await running
    return answer
  }

  /** `occasion`'s round of `one`, unless something is on it already; an Update waits for it. */
  const exclusive = async (one: Kept, occasion: Occasion): Promise<string[] | undefined> => {
    if (one.running && occasion !== 'update') return undefined
    return serially(one, () => keepOne(one, occasion))
  }

  const round = async (occasion: Occasion): Promise<void> => {
    if (stopped) return
    const rounds = await Promise.all(follow().map((one) => exclusive(one, occasion)))
    if (stopped) return
    const updated = rounds.some((moved) => moved !== undefined)
    const moved = rounds.flatMap((ids) => ids ?? [])
    if (updated) context.reread(moved)
    tell(moved, updated)
  }

  const branches = async (name: string): Promise<RepositoryBranches | undefined> => {
    const one = named(name)
    if (!one) return undefined
    const listed = await serially(one, async () => {
      const read = remember(one, await readRepository(one.top, run))
      if (!read) return { read, list: null }
      return { read, list: await listBranches(one.top, read.remote, run) }
    })
    const read = listed?.read
    // another git holds it now: no list, and why
    if (!read || !listed?.list) return { local: [], remote: [], blocked: 'busy' }
    const blocked = heldOff(one) ?? (read.changed ? 'local-changes' : undefined)
    return {
      ...(read.branch === null ? {} : { current: read.branch }),
      local: listed.list.local,
      remote: listed.list.remote,
      ...(blocked === undefined ? {} : { blocked }),
    }
  }

  const switchTo = async (name: string, branch: string): Promise<KeeperAnswer> => {
    const one = named(name)
    if (!one) return refusal('unknown-repository')
    const switched = await serially(one, async () => {
      // what holds it off is asked once nothing else is on it: a turn may have started meanwhile
      const held = heldOff(one)
      if (held) return { status: 'refused' as const, why: held }
      const done = await moves(switchBranch(one.top, branch, run))
      if (done.status === 'refused') return done
      remember(one, await readRepository(one.top, run))
      one.refused = undefined
      return { ...done, moved: await movedBetween(one, done.from, done.to) }
    })
    if (!switched) return refusal('busy')
    if (switched.status === 'refused') {
      tell()
      return refusal(switched.why)
    }
    if (switched.from !== switched.to) context.reread(switched.moved)
    tell(switched.moved, switched.from !== switched.to)
    return { ok: true }
  }

  /** The agent's turn on `one` ended: read where its branch now stands, and say it. */
  const settle = async (
    one: Kept,
    resolution: Resolving,
    end: { finalText: string },
  ): Promise<void> => {
    const outcome = await serially(one, async () => {
      if (one.resolution !== resolution) return undefined
      const read = await readRepository(one.top, run)
      const head = read?.head ?? null
      const merged = head !== null && (await holds(one.top, resolution.target, run))
      if (!merged) {
        one.resolution = { ...resolution, status: 'unresolved', head }
        remember(one, read)
        return []
      }
      const files = resolution.head ? await changedFiles(one.top, resolution.head, head, run) : null
      const checks = checksOf(end.finalText)
      one.resolution = {
        chatId: resolution.chatId,
        status: 'resolved',
        head,
        target: resolution.target,
        ...(files === null ? {} : { fileCount: files.length, files: files.slice(0, FILES_NAMED) }),
        ...(checks === undefined ? {} : { checks }),
      }
      one.refused = undefined
      remember(one, read)
      return resolution.head === head ? [] : domainsMoved(one.top, files)
    })
    if (outcome === undefined || stopped) return
    if (outcome.length > 0) context.reread(outcome)
    tell(outcome, true)
  }

  const resolveOne = async (name: string): Promise<KeeperAnswer> => {
    const one = named(name)
    if (!one) return refusal('unknown-repository')
    const read = await serially(one, async () => remember(one, await readRepository(one.top, run)))
    if (!read) return refusal('busy')
    // asked again past the reading: another Resolve may have started meanwhile
    const held = heldOff(one)
    if (held) return refusal(held)
    if (read.branch === null) return refusal('detached')
    if (!resolvableOf(read, one.refused) || read.remote === null || read.defaultBranch === null)
      return refusal('current')
    const holding = context
      .domains()
      .filter((domain) => resolve(gitTop(domain.root) ?? domain.root) === one.top)
      .map((domain) => agentPath(context.root, domain.root))
    one.starting = true
    tell()
    let started: StartedTurn | { readonly error: string }
    try {
      started = await context.startTurn({
        title: resolutionTitle(one.name),
        message: resolutionInstruction({
          name: one.name,
          path: agentPath(context.root, one.top),
          branch: read.branch,
          remote: read.remote,
          defaultBranch: read.defaultBranch,
          behind: read.behind,
          ahead: read.ahead,
          changed: read.changed,
          domains: holding,
        }),
      })
    } catch (error) {
      started = { error: errorMessage(error) }
    } finally {
      one.starting = false
    }
    if ('error' in started) {
      tell()
      return refusal('agent', started.error)
    }
    const resolution: Resolving = {
      chatId: started.chatId,
      status: 'running',
      head: read.head,
      target: read.upstream!,
    }
    one.resolution = resolution
    tell(undefined, true)
    void started.ended
      .catch(() => ({ finalText: '' }))
      .then((end) => settle(one, resolution, end))
      .catch((error: unknown) =>
        console.error(`  Domain Studio — reading ${one.top} after the agent failed:`, error),
      )
    return { ok: true }
  }

  return {
    standing,
    sync: round,
    update: () => round('update'),
    branches,
    switchTo,
    resolve: resolveOne,
    async stop() {
      stopped = true
      // a fetch under way moves remote-tracking refs only: it ends by itself, and no fast-forward
      // follows it. A fast-forward or a switch under way ends before the stop answers.
      await Promise.allSettled([...moving])
    },
  }
}

/** Where `path` is from the agent's working directory, the Project's folder: `.` for that one. */
function agentPath(root: string, path: string): string {
  const rel = relative(resolve(root), resolve(path)).replaceAll('\\', '/')
  return rel === '' ? '.' : `./${rel}`
}

let current: { keeper: Keeper; timer: ReturnType<typeof setInterval> } | undefined

/** Keep the Project of `context` current from now on: a round now, then one every minute. */
export function startKeeping(context: KeeperContext): Keeper {
  // one Project is kept at a time
  void stopKeeping()
  const keeper = createKeeper(context)
  const timer = setInterval(() => void keeper.sync('look'), LOOK_EVERY_MS)
  // looking at the repositories is never the reason the process stays alive
  timer.unref?.()
  current = { keeper, timer }
  void keeper.sync('open')
  return keeper
}

/** Stop keeping the open Project current: once it answers, no git runs for it. */
export async function stopKeeping(): Promise<void> {
  const held = current
  current = undefined
  if (!held) return
  clearInterval(held.timer)
  await held.keeper.stop()
}

/** The keeper of the open Project; none while no Project is open. */
export const keeping = (): Keeper | undefined => current?.keeper
