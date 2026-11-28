/**
 * The Workspace's folder as git sees it: the repository it stands in, the branch checked out, how
 * it stands against its upstream, what differs from `HEAD` under it, and the repository's other
 * working trees. Read with three git commands; a folder git does not know reads as no repository,
 * and a machine without git as git being unavailable. Nothing here throws.
 *
 * Initializing a repository is the one write: `git init` in the folder, and a `.gitignore` line
 * for the Studio's cache. It makes no commit.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'

import type {
  RepositoryAbsence,
  RepositoryInit,
  RepositoryState,
  Upstream,
  WorkspaceRepository,
  Worktree,
} from '../../shared/contracts/repository'

import { STUDIO_CACHE_IGNORE } from '../../shared/contracts/repository'
import { type CapturedProcess, captureProcess } from '../process'

/** How long one git command may take; past it, it answers nothing. */
const GIT_TIMEOUT_MS = 15_000
const COMMIT = /^[0-9a-f]{40,64}$/

const run = (root: string, args: readonly string[]): Promise<CapturedProcess> =>
  captureProcess(['git', '-C', root, ...args], { timeoutMs: GIT_TIMEOUT_MS })

const answered = (result: CapturedProcess) =>
  result.exitCode === 0 && !result.timedOut && !result.spawnError

/** A folder through its symlinks, so two spellings of one folder compare equal. */
function canonical(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** A folder as a reader writes it: `~` for their home folder. */
export function displayPath(path: string, home = homedir()): string {
  if (home === '' || home === '/') return path
  if (path === home) return '~'
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

/** Why git answered nothing for the folder: it knows no repository there, or it did not run. */
function absenceOf(result: CapturedProcess): RepositoryAbsence {
  // 128 is git's own refusal; anything else (not found, killed, timed out) is git not answering
  return result.exitCode === 128 && !result.timedOut && !result.spawnError
    ? 'not-a-repository'
    : 'git-unavailable'
}

/** `git status --porcelain=v2 --branch`: the branch's headers, then one line per differing file. */
export function parseStatus(
  text: string,
): Pick<RepositoryState, 'branch' | 'head' | 'upstream' | 'changed'> {
  let branch: string | undefined
  let head: string | undefined
  let upstreamName: string | undefined
  let ahead = 0
  let behind = 0
  let changed = 0
  for (const line of text.split('\n')) {
    if (line === '') continue
    if (!line.startsWith('# ')) {
      changed += 1
      continue
    }
    const [key, ...rest] = line.slice(2).split(' ')
    const value = rest.join(' ')
    if (key === 'branch.oid' && COMMIT.test(value)) head = value
    else if (key === 'branch.head' && value !== '(detached)') branch = value
    else if (key === 'branch.upstream') upstreamName = value
    else if (key === 'branch.ab') {
      const counts = /^\+(\d+) -(\d+)$/.exec(value)
      if (counts) {
        ahead = Number(counts[1])
        behind = Number(counts[2])
      }
    }
  }
  const upstream: Upstream | undefined =
    upstreamName === undefined ? undefined : { name: upstreamName, ahead, behind }
  return {
    ...(branch === undefined ? {} : { branch }),
    ...(head === undefined ? {} : { head }),
    ...(upstream === undefined ? {} : { upstream }),
    changed,
  }
}

/** `git worktree list --porcelain`: one block per working tree, the main one first. */
export function parseWorktrees(text: string, top: string): Worktree[] {
  const here = canonical(top)
  const worktrees: Worktree[] = []
  for (const block of text.split('\n\n')) {
    let path: string | undefined
    let branch: string | undefined
    let head: string | undefined
    let bare = false
    for (const line of block.split('\n')) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length)
      else if (line.startsWith('HEAD ') && COMMIT.test(line.slice(5))) head = line.slice(5)
      else if (line.startsWith('branch refs/heads/'))
        branch = line.slice('branch refs/heads/'.length)
      else if (line === 'bare') bare = true
    }
    // a bare repository holds no working tree to read
    if (path === undefined || bare) continue
    worktrees.push({
      path,
      ...(branch === undefined ? {} : { branch }),
      ...(head === undefined ? {} : { head }),
      main: worktrees.length === 0,
      current: canonical(path) === here,
    })
  }
  return worktrees
}

/** The Workspace's folder and the repository it stands in. */
export async function readRepository(root: string): Promise<WorkspaceRepository> {
  const display = displayPath(root)
  const top = await run(root, ['rev-parse', '--show-toplevel'])
  if (!answered(top)) return { root, display, git: null, absent: absenceOf(top) }
  const topPath = top.stdout.trim()
  const [status, listed] = await Promise.all([
    run(root, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal', '--', '.']),
    run(root, ['worktree', 'list', '--porcelain']),
  ])
  if (!answered(status)) return { root, display, git: null, absent: 'git-unavailable' }
  const within = relative(canonical(topPath), canonical(root)).split('\\').join('/')
  return {
    root,
    display,
    git: {
      top: topPath,
      within,
      ...parseStatus(status.stdout),
      worktrees: answered(listed) ? parseWorktrees(listed.stdout, topPath) : [],
    },
  }
}

/**
 * Reads of one key, shared: while one is under way, every caller that arrives waits for a single
 * read that follows it. The one under way may predate what a caller just saw change, so its
 * answer is never handed to a later caller; a burst of callers costs two reads, not one each.
 */
export function coalesced<T>(read: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const reads = new Map<string, { current: Promise<T>; next?: Promise<T> }>()
  const begin = (key: string): Promise<T> => {
    const entry: { current: Promise<T>; next?: Promise<T> } = {
      current: read(key).finally(() => {
        if (reads.get(key) === entry) reads.delete(key)
      }),
    }
    reads.set(key, entry)
    return entry.current
  }
  return (key) => {
    const running = reads.get(key)
    if (running === undefined) return begin(key)
    running.next ??= running.current.then(
      () => begin(key),
      () => begin(key),
    )
    return running.next
  }
}

/** `readRepository`, shared by the callers of one moment: a change of sources announces itself in bursts. */
export const readRepositoryShared = coalesced(readRepository)

/** `.gitignore` in `root` ignores the Studio's cache; true when the line had to be written. */
function ignoreStudioCache(root: string): boolean {
  const file = join(root, '.gitignore')
  const before = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const lines = before.split('\n').map((line) => line.trim())
  if (lines.includes(STUDIO_CACHE_IGNORE) || lines.includes(`/${STUDIO_CACHE_IGNORE}`)) return false
  const separator = before === '' || before.endsWith('\n') ? '' : '\n'
  writeFileSync(file, `${before}${separator}${STUDIO_CACHE_IGNORE}\n`)
  return true
}

/**
 * Makes the Workspace's folder a repository: `git init` there, and a `.gitignore` line for the
 * Studio's cache. Refused where a repository already holds the folder, or without git. Nothing is
 * added to the index and no commit is made: what goes in the first commit is the reader's.
 */
export async function initRepository(root: string): Promise<RepositoryInit> {
  const before = await readRepository(root)
  if (before.git !== null)
    return { ok: false, error: `This folder is already in the repository at ${before.git.top}.` }
  if (before.absent === 'git-unavailable')
    return { ok: false, error: 'git did not answer on this machine: install it, then try again.' }
  const made = await run(root, ['init'])
  if (!answered(made))
    return {
      ok: false,
      error: made.stderr.trim() || made.spawnError || 'git init did not succeed.',
    }
  let ignored = false
  try {
    ignored = ignoreStudioCache(root)
  } catch {
    // the repository stands without the line: the reader adds it, nothing else depends on it
  }
  return { ok: true, repository: await readRepository(root), ignored }
}
