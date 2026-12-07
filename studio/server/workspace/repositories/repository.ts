/**
 * One git repository of the Project, as the Studio keeps it current: where it stands against its
 * remote's default branch, its branches, a fetch, a fast-forward, and a switch the person asks for.
 * Nothing else is ever run in it: no merge that makes a commit, no rebase, stash, reset or forced
 * checkout, and no conflict resolved. A fetch moves remote-tracking refs only; a fast-forward moves
 * the default branch to the commit just read, and only when the working tree holds no change of its
 * own and the branch no commit of its own; a switch runs only on a tree with no tracked change.
 *
 * No git runs while another git holds the repository's index lock, and nothing here asks the
 * person anything: a prompt for a password or a passphrase fails the command instead.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { captureProcess, type ChildRunner } from '../../process'
import { answered, parseStatus, runGit } from '../git'

/** Where one repository stands, as one reading saw it. */
export interface RepositoryRead {
  readonly top: string
  /** `HEAD`'s commit; null before the first commit */
  readonly head: string | null
  /** the branch `HEAD` is on; null when it is detached */
  readonly branch: string | null
  /** the remote it is kept current with; null when it has none */
  readonly remote: string | null
  /** the remote's default branch (`origin/HEAD`, else `main`, else `master`); null when unknown */
  readonly defaultBranch: string | null
  /** the commit the remote's default branch was at when last fetched */
  readonly upstream: string | null
  /** commits `HEAD` has that `upstream` has not */
  readonly ahead: number
  /** commits `upstream` has that `HEAD` has not */
  readonly behind: number
  /** a tracked file changed, or a merge, rebase, cherry-pick or revert is under way */
  readonly changed: boolean
  /** commits `HEAD` has that its branch's own upstream has not; null when it tracks none */
  readonly unpushed: number | null
}

/** The git folders of the working tree at `top`: its own, and the one its worktrees share. */
interface GitDirs {
  readonly gitDir: string
  readonly commonDir: string
}

/** Read from the files git keeps, so finding them runs no git. Null where `top` holds none. */
export function gitDirsOf(top: string): GitDirs | null {
  const dotGit = join(top, '.git')
  let gitDir: string
  try {
    if (statSync(dotGit).isDirectory()) gitDir = dotGit
    else {
      // a linked worktree or a submodule: `gitdir: <path>`, relative to the working tree
      const named = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim()
      if (!named) return null
      gitDir = resolve(top, named)
    }
  } catch {
    return null
  }
  let commonDir = gitDir
  try {
    commonDir = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim())
  } catch {
    // a repository's own folder: no worktree shares it
  }
  return { gitDir, commonDir }
}

/** Whether another git holds the repository: its index lock, or its shared one, is there. */
export function lockHeld(top: string): boolean {
  const dirs = gitDirsOf(top)
  if (!dirs) return false
  return (
    existsSync(join(dirs.gitDir, 'index.lock')) || existsSync(join(dirs.commonDir, 'index.lock'))
  )
}

/** What a merge, rebase, cherry-pick or revert under way leaves in the git folder. */
const UNDER_WAY = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']

/** `git status` without a write: the index is not refreshed, so no lock is taken. */
const STATUS = [
  '--no-optional-locks',
  'status',
  '--porcelain=v2',
  '--branch',
  '-z',
  '--untracked-files=no',
] as const

/**
 * What git runs on for the Studio's own commands: it never prompts, never opens a credential
 * window, never stashes, never runs its housekeeping behind a fetch, and never opens an editor.
 */
const QUIET_CONFIG = [
  '-c',
  'gc.auto=0',
  '-c',
  'maintenance.auto=false',
  '-c',
  'merge.autoStash=false',
  '-c',
  'credential.interactive=never',
] as const

const QUIET_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: '0',
  // an empty askpass is no askpass: git does not fall back to SSH_ASKPASS
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  GCM_INTERACTIVE: 'never',
  GIT_MERGE_AUTOEDIT: 'no',
  GIT_EDITOR: 'true',
  LC_ALL: 'C',
}

/** How long a fetch may take; past it, it failed. */
const FETCH_TIMEOUT_MS = 120_000

/** The remote a repository is kept current with: `origin`, else its one remote. */
async function remoteOf(top: string, run: ChildRunner): Promise<string | null> {
  const listed = await runGit(top, ['remote'], run)
  if (!answered(listed)) return null
  const remotes = listed.stdout.split('\n').filter(Boolean)
  if (remotes.includes('origin')) return 'origin'
  return remotes.length === 1 ? remotes[0]! : null
}

/** The remote's default branch and its commit, as last fetched. */
async function defaultOf(
  top: string,
  remote: string,
  run: ChildRunner,
): Promise<{ branch: string; commit: string } | null> {
  const prefix = `refs/remotes/${remote}/`
  const listed = await runGit(
    top,
    ['for-each-ref', '--format=%(refname)%00%(symref)%00%(objectname)', prefix],
    run,
  )
  if (!answered(listed)) return null
  const refs = new Map<string, { symref: string; commit: string }>()
  for (const line of listed.stdout.split('\n')) {
    const [name, symref, commit] = line.split('\0')
    if (name && commit) refs.set(name, { symref: symref ?? '', commit })
  }
  const named = refs.get(`${prefix}HEAD`)?.symref
  const candidates = [named, `${prefix}main`, `${prefix}master`]
  for (const candidate of candidates) {
    if (!candidate?.startsWith(prefix)) continue
    const found = refs.get(candidate)
    if (found && !found.symref)
      return { branch: candidate.slice(prefix.length), commit: found.commit }
  }
  return null
}

/** Commits each side has that the other has not: `HEAD`'s, then `upstream`'s. */
async function distance(
  top: string,
  head: string,
  upstream: string,
  run: ChildRunner,
): Promise<{ ahead: number; behind: number } | null> {
  if (head === upstream) return { ahead: 0, behind: 0 }
  const counted = await runGit(
    top,
    ['rev-list', '--left-right', '--count', `${head}...${upstream}`],
    run,
  )
  if (!answered(counted)) return null
  const [ahead, behind] = counted.stdout.trim().split(/\s+/).map(Number)
  return Number.isInteger(ahead) && Number.isInteger(behind)
    ? { ahead: ahead!, behind: behind! }
    : null
}

/**
 * Where the repository at `top` stands, read with git's local data alone: no network. Null where
 * git answers nothing (not a repository, no git), or while another git holds it.
 */
export async function readRepository(
  top: string,
  run: ChildRunner = captureProcess,
): Promise<RepositoryRead | null> {
  const dirs = gitDirsOf(top)
  if (!dirs || lockHeld(top)) return null
  const status = await runGit(top, STATUS, run)
  if (!answered(status)) return null
  const { head, branch, unpushed, changes } = parseStatus(status.stdout)
  const underWay = UNDER_WAY.some((name) => existsSync(join(dirs.gitDir, name)))
  const remote = await remoteOf(top, run)
  const fetched = remote === null ? null : await defaultOf(top, remote, run)
  const apart =
    head !== undefined && fetched !== null ? await distance(top, head, fetched.commit, run) : null
  return {
    top,
    head: head ?? null,
    branch: branch ?? null,
    remote,
    defaultBranch: fetched?.branch ?? null,
    upstream: fetched?.commit ?? null,
    ahead: apart?.ahead ?? 0,
    behind: apart?.behind ?? 0,
    changed: changes.length > 0 || underWay,
    unpushed: unpushed ?? null,
  }
}

/**
 * Fetch the repository's remote: its remote-tracking refs move, nothing else does. Answers
 * whether it did; refused while another git holds the repository.
 */
export async function fetchRepository(
  top: string,
  remote: string,
  run: ChildRunner = captureProcess,
): Promise<boolean> {
  if (lockHeld(top)) return false
  const fetched = await runGit(
    top,
    [...QUIET_CONFIG, 'fetch', '--quiet', '--no-recurse-submodules', '--', remote],
    run,
    { timeoutMs: FETCH_TIMEOUT_MS, env: QUIET_ENV },
  )
  return answered(fetched)
}

/**
 * Whether a fast-forward takes the repository to its remote's default branch: `HEAD` is on that
 * branch, no tracked file changed, the branch has no commit of its own, and the remote moved.
 */
export function fastForwardable(read: RepositoryRead): boolean {
  return (
    read.head !== null &&
    read.upstream !== null &&
    read.branch !== null &&
    read.branch === read.defaultBranch &&
    !read.changed &&
    read.ahead === 0 &&
    read.behind > 0
  )
}

/** What a fast-forward did: moved `HEAD` from one commit to the next, or nothing. */
export type FastForward =
  | { readonly status: 'updated'; readonly from: string; readonly to: string }
  | { readonly status: 'refused' }

/**
 * Fast-forward the repository to the commit `read` saw its remote's default branch at, once a
 * fresh reading still finds it fast-forwardable from the same `HEAD`. Git itself refuses a
 * fast-forward that would overwrite a file it does not track; nothing changes then.
 */
export async function fastForward(
  read: RepositoryRead,
  run: ChildRunner = captureProcess,
): Promise<FastForward> {
  const now = await readRepository(read.top, run)
  if (
    !now ||
    !fastForwardable(now) ||
    now.head !== read.head ||
    now.upstream !== read.upstream ||
    lockHeld(read.top)
  )
    return { status: 'refused' }
  const merged = await runGit(
    read.top,
    [...QUIET_CONFIG, 'merge', '--ff-only', '--quiet', now.upstream!],
    run,
    { env: QUIET_ENV },
  )
  if (!answered(merged)) return { status: 'refused' }
  return { status: 'updated', from: now.head!, to: now.upstream! }
}

/** The files a fast-forward changed, from the top of the working tree; null when unknown. */
export async function changedFiles(
  top: string,
  from: string,
  to: string,
  run: ChildRunner = captureProcess,
): Promise<string[] | null> {
  if (lockHeld(top)) return null
  const listed = await runGit(top, ['diff', '--name-only', '-z', from, to], run)
  if (!answered(listed)) return null
  return listed.stdout.split('\0').filter(Boolean)
}

/** A repository's branches: its own, and its remote's it has none of its own for. */
export interface BranchList {
  /** its own branches, the most recently committed first */
  readonly local: string[]
  /** its remote's branches it has none of its own for, the most recently committed first */
  readonly remote: string[]
}

/** The repository's branches, with git's local data alone; null where git answers nothing. */
export async function listBranches(
  top: string,
  remote: string | null,
  run: ChildRunner = captureProcess,
): Promise<BranchList | null> {
  const remotePrefix = remote === null ? null : `refs/remotes/${remote}/`
  const listed = await runGit(
    top,
    [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname)%00%(symref)',
      'refs/heads/',
      ...(remotePrefix === null ? [] : [remotePrefix]),
    ],
    run,
  )
  if (!answered(listed)) return null
  const local: string[] = []
  const remotes: string[] = []
  for (const line of listed.stdout.split('\n')) {
    const [name, symref] = line.split('\0')
    // `origin/HEAD` names another of them
    if (!name || symref) continue
    if (name.startsWith('refs/heads/')) local.push(name.slice('refs/heads/'.length))
    else if (remotePrefix !== null && name.startsWith(remotePrefix))
      remotes.push(name.slice(remotePrefix.length))
  }
  const own = new Set(local)
  return { local, remote: remotes.filter((name) => !own.has(name)) }
}

/** What a switch did: moved `HEAD` from one commit to another, or why it did not. */
export type Switch =
  | { readonly status: 'switched'; readonly from: string | null; readonly to: string | null }
  | {
      readonly status: 'refused'
      readonly why: 'local-changes' | 'unknown-branch' | 'refused' | 'busy'
    }

/** How long a switch may take: a large working tree takes a while to write. */
const SWITCH_TIMEOUT_MS = 60_000

/**
 * Switch the repository at `top` to `branch`: one of its own, or its remote's, which then becomes
 * one of its own following it. Runs only on a working tree with no tracked change and nothing
 * under way, never forced: git itself refuses a switch that would overwrite a file it does not
 * track, and nothing changes then.
 */
export async function switchBranch(
  top: string,
  branch: string,
  run: ChildRunner = captureProcess,
): Promise<Switch> {
  const read = await readRepository(top, run)
  if (!read) return { status: 'refused', why: 'busy' }
  if (read.changed) return { status: 'refused', why: 'local-changes' }
  if (read.branch === branch) return { status: 'switched', from: read.head, to: read.head }
  const branches = await listBranches(top, read.remote, run)
  // only a branch it lists is named to git: no name of the page's reaches it as an option
  const own = branches?.local.includes(branch) ?? false
  if ((!own && !branches?.remote.includes(branch)) || branch.startsWith('-'))
    return { status: 'refused', why: 'unknown-branch' }
  if (lockHeld(top)) return { status: 'refused', why: 'busy' }
  const switched = await runGit(
    top,
    [
      ...QUIET_CONFIG,
      'switch',
      '--quiet',
      ...(own ? ['--no-guess', branch] : ['--track', `${read.remote}/${branch}`]),
    ],
    run,
    { timeoutMs: SWITCH_TIMEOUT_MS, env: QUIET_ENV },
  )
  if (!answered(switched)) return { status: 'refused', why: 'refused' }
  const now = await readRepository(top, run)
  return { status: 'switched', from: read.head, to: now?.head ?? null }
}

/** Whether `commit` is in `HEAD`'s history; false where git answers nothing. */
export async function holds(
  top: string,
  commit: string,
  run: ChildRunner = captureProcess,
): Promise<boolean> {
  const asked = await runGit(top, ['merge-base', '--is-ancestor', commit, 'HEAD'], run)
  return answered(asked)
}
