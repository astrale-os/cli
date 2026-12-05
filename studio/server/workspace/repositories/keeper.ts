/**
 * Keeping the open Project's git repositories current with their remote's default branch, by
 * itself, in the background.
 *
 * The Project's repositories are the working trees that hold its Domains, and its folder's own,
 * each at or below the Project's folder: a repository the folder only sits in is never touched.
 *
 * Each is fetched when the Project opens, when a page regains focus, and every few minutes. A
 * fetch that fails (offline, a credential refused) says nothing and is tried again later, each
 * time later; failing for long, the repository reads as offline. One on its default branch, with
 * no change of its own and no commit of its own, is fast-forwarded to what was fetched when
 * "Keep up to date" is on and no agent turn, Publish, opening or install is under way, and the
 * Domains whose files moved are read again. Anything else is left exactly as it is and, where
 * keeping it current takes the person, said (`RepositoryNeed`).
 *
 * One repository is worked on by one round at a time, and never while another git holds it.
 */
import { basename, relative, resolve, sep } from 'node:path'

import type { ProjectRepositories, RepositoryNeed } from '../../../shared/contracts/repositories'
import type { StudioEvent } from '../../../shared/contracts/runtime'
import type { DomainHandle } from '../../domain/registry'

import { captureProcess, type ChildRunner } from '../../process'
import { gitTop } from '../git'
import {
  changedFiles,
  fastForward,
  fastForwardable,
  fetchRepository,
  gitDirsOf,
  readRepository,
  type RepositoryRead,
} from './repository'

/** How often a repository is fetched while its fetches succeed. */
export const FETCH_EVERY_MS = 5 * 60_000
/** How often the repositories are looked at: a fetch that is due, a change of their own. */
export const LOOK_EVERY_MS = 60_000
/** A focus fetches again only what was not fetched this recently. */
export const FOCUS_GAP_MS = 60_000
/** The first retry after a failed fetch; each next one waits twice as long, up to the last. */
const RETRY_FIRST_MS = 60_000
const RETRY_LAST_MS = 30 * 60_000
/** Failing this long, and this many times, a repository reads as offline. */
export const OFFLINE_AFTER_MS = 30 * 60_000
const OFFLINE_FAILURES = 3

/** Why a round runs: it decides what is fetched. */
export type Occasion = 'open' | 'look' | 'focus' | 'update'

/** What a keeper works with: the open Project, and the Studio around it. */
export interface KeeperContext {
  readonly root: string
  /** the Project's Domains, as registered now */
  readonly domains: () => readonly DomainHandle[]
  /** "Keep up to date", as saved now */
  readonly keepUpToDate: () => boolean
  /** whether work under way in this repository holds a fast-forward off */
  readonly holdsOff: (top: string) => boolean
  /** a fast-forward moved these Domains' files (none, maybe), and maybe added or removed some */
  readonly reread: (domainIds: readonly string[]) => void
  readonly notify: (event: StudioEvent) => void
  readonly now?: () => number
  readonly run?: ChildRunner
}

export interface Keeper {
  /** Every repository of the Project, as last read. */
  standing(): ProjectRepositories
  /** One round: each repository read, fetched when `occasion` makes it due, kept current. */
  sync(occasion: Occasion): Promise<void>
  /** Fast-forward every repository a fast-forward brings current, "Keep up to date" or not. */
  update(): Promise<void>
  /** No round starts, and no fast-forward; answers once the one under way ends. */
  stop(): Promise<void>
}

/** One repository, as the keeper follows it. */
interface Kept {
  readonly top: string
  readonly name: string
  read?: RepositoryRead
  /** the round working on it */
  running?: Promise<void>
  fetchedAt?: number
  nextFetchAt: number
  failures: number
  failingSince?: number
  /** the remote commit a fast-forward to was refused: git found a file of the person's in the way */
  refused?: string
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

/** How long after `failures` failed fetches in a row the next is tried. */
export function retryAfter(failures: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1), RETRY_LAST_MS)
}

export function createKeeper(context: KeeperContext): Keeper {
  const now = context.now ?? Date.now
  const run = context.run ?? captureProcess
  const kept = new Map<string, Kept>()
  let stopped = false
  let said = ''
  /** the fast-forwards under way: a stop waits for them, never for a fetch */
  const merging = new Set<Promise<unknown>>()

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

  const offline = (one: Kept): boolean =>
    one.failingSince !== undefined &&
    one.failures >= OFFLINE_FAILURES &&
    now() - one.failingSince >= OFFLINE_AFTER_MS

  const standing = (): ProjectRepositories => {
    const keepUpToDate = context.keepUpToDate()
    return {
      keepUpToDate,
      repositories: [...kept.values()].map((one) => {
        const need = needOf(one.read, { keepUpToDate, refused: one.refused, offline: offline(one) })
        return {
          name: one.name,
          ...(need === undefined ? {} : { need }),
          ...(need === 'other-branch' && one.read?.branch ? { branch: one.read.branch } : {}),
        }
      }),
    }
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

  /** One repository's round: the Domains a fast-forward moved, or none when none ran. */
  const keepOne = async (one: Kept, occasion: Occasion): Promise<string[] | undefined> => {
    let read = await readRepository(one.top, run)
    // another git holds it, or it is no repository any more: what was known stands
    if (!read) return undefined
    one.read = read
    const fetched = read.remote !== null && fetchDue(one, occasion)
    if (fetched) {
      await fetch(one, read.remote!)
      if (stopped) return undefined
      read = (await readRepository(one.top, run)) ?? read
      one.read = read
    }
    const wanted =
      occasion === 'update'
        ? needOf(read, { keepUpToDate: false, offline: false }) === 'behind'
        : context.keepUpToDate() && fastForwardable(read)
    // a refusal stands until the remote moves, or a fetch, a focus or an Update tries again
    const retry = fetched || occasion !== 'look' || one.refused !== read.upstream
    if (!wanted || !retry || stopped || context.holdsOff(one.top)) return undefined
    const merge = fastForward(read, run)
    merging.add(merge)
    const moved = await merge.finally(() => merging.delete(merge))
    if (moved.status === 'refused') {
      // read again: what refused it may be a change of the person's, said as such
      const again = await readRepository(one.top, run)
      if (again) one.read = again
      if (again && fastForwardable(again) && again.upstream === read.upstream)
        one.refused = read.upstream ?? undefined
      return undefined
    }
    one.refused = undefined
    one.read = (await readRepository(one.top, run)) ?? one.read
    return domainsMoved(one.top, await changedFiles(one.top, moved.from, moved.to, run))
  }

  /** `occasion`'s round of `one`, unless a round is on it already; an Update waits for it. */
  const exclusive = async (one: Kept, occasion: Occasion): Promise<string[] | undefined> => {
    if (one.running) {
      if (occasion !== 'update') return undefined
      await one.running
    }
    if (stopped) return undefined
    let moved: string[] | undefined
    const work = keepOne(one, occasion)
      .then((ids) => {
        moved = ids
      })
      .catch((error: unknown) => {
        console.error(`  Domain Studio — keeping ${one.top} current failed:`, error)
      })
      .finally(() => {
        if (one.running === work) one.running = undefined
      })
    one.running = work
    await work
    return moved
  }

  const round = async (occasion: Occasion): Promise<void> => {
    if (stopped) return
    const rounds = await Promise.all(follow().map((one) => exclusive(one, occasion)))
    if (stopped) return
    const updated = rounds.some((moved) => moved !== undefined)
    const moved = rounds.flatMap((ids) => ids ?? [])
    if (updated) context.reread(moved)
    const told = JSON.stringify(standing())
    if (!updated && told === said) return
    said = told
    context.notify({ type: 'repositories', ...(moved.length > 0 ? { updated: moved } : {}) })
  }

  return {
    standing,
    sync: round,
    update: () => round('update'),
    async stop() {
      stopped = true
      // a fetch under way moves remote-tracking refs only: it ends by itself, and no fast-forward
      // follows it. One under way ends before the stop answers.
      await Promise.allSettled([...merging])
    },
  }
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
