/**
 * The one way the Studio asks git: each command through the Studio's runner within
 * `GIT_TIMEOUT_MS`, and one reading of what `git status` prints. A folder git does not know, or a
 * machine without git, reads as no answer: nothing here throws.
 */
import { existsSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

import type { Upstream } from '../../shared/contracts/repository'

import { captureProcess, type CapturedProcess, type ChildRunner } from '../process'

/** How long one git command may take; past it, it answers nothing. */
const GIT_TIMEOUT_MS = 15_000

/** One git command run in `root`. */
export const runGit = (
  root: string,
  args: readonly string[],
  run: ChildRunner = captureProcess,
): Promise<CapturedProcess> => run(['git', '-C', root, ...args], { timeoutMs: GIT_TIMEOUT_MS })

/** Whether a git command answered: it ran, in time, and succeeded. */
export const answered = (result: CapturedProcess): boolean =>
  result.exitCode === 0 && !result.timedOut && !result.spawnError

/** A commit id in lower case: SHA-1, or SHA-256. */
export const COMMIT = /^[0-9a-f]{40,64}$/

/** A full SHA-1 commit, as a deployment record holds it. */
const SHA1_COMMIT = /^[0-9a-f]{40}$/

/**
 * The top of the git working tree that holds `root`: the nearest folder, `root` or above, with a
 * `.git` entry (a folder, or a file for a linked worktree or a submodule). None outside git.
 */
export function gitTop(root: string): string | undefined {
  let dir = resolve(root)
  while (true) {
    if (existsSync(resolve(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/** `git diff` scoped to the schema dir: its stdout (possibly ''), or null where git answers nothing. */
export async function gitDiff(root: string, schemaDirName: string): Promise<string | null> {
  const top = gitTop(root)
  if (top === undefined) return null
  // Path to the schema dir relative to the top (forward-slashed for git).
  const rel = relative(top, resolve(root, schemaDirName)).split('\\').join('/')
  const diff = await runGit(top, ['diff', '--', rel || '.'])
  return answered(diff) ? diff.stdout : null
}

/** What one `git status` says of a working tree. */
export interface GitStatus {
  /** the branch checked out; none when `HEAD` is detached */
  readonly branch?: string
  /** `HEAD`'s commit; none before the first commit */
  readonly head?: string
  readonly upstream?: Upstream
  /**
   * Every change from `HEAD`, tracked or untracked (ignored files never count): its path relative
   * to the top of the working tree, an untracked directory's ending in `/`; a rename is its new
   * path and the one it had.
   */
  readonly changes: ReadonlyArray<readonly string[]>
}

/** The `git status` arguments `parseStatus` reads: porcelain v2, branch headers, NUL-separated. */
export const STATUS_ARGS = [
  'status',
  '--porcelain=v2',
  '--branch',
  '-z',
  '--untracked-files=normal',
] as const

/** What `git status` printed with `STATUS_ARGS`. */
export function parseStatus(printed: string): GitStatus {
  let branch: string | undefined
  let head: string | undefined
  let upstreamName: string | undefined
  let ahead = 0
  let behind = 0
  const changes: string[][] = []
  const entries = printed.split('\0')
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    if (entry.startsWith('# ')) {
      const [key, ...rest] = entry.slice(2).split(' ')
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
      continue
    }
    const fields = entry.split(' ')
    // each kind has a fixed count of fields before its path, which may hold spaces
    const pathAfter = (count: number) => fields.slice(count).join(' ')
    if (fields[0] === '1') changes.push([pathAfter(8)])
    // a rename's path is followed by the one it had, as an entry of its own
    else if (fields[0] === '2') changes.push([pathAfter(9), entries[(index += 1)] ?? ''])
    else if (fields[0] === 'u') changes.push([pathAfter(10)])
    else if (fields[0] === '?') changes.push([pathAfter(1)])
  }
  return {
    ...(branch === undefined ? {} : { branch }),
    ...(head === undefined ? {} : { head }),
    ...(upstreamName === undefined ? {} : { upstream: { name: upstreamName, ahead, behind } }),
    changes,
  }
}

/** A working tree as one `git status` saw it: `HEAD`, and every change from it. */
export interface GitTree {
  readonly top: string
  /** Null before the first commit, or for a repository whose commits are not SHA-1. */
  readonly head: string | null
  readonly changes: GitStatus['changes']
}

/**
 * The working tree whose root is `top` (`gitTop`), read with one git command. Null where git
 * answers nothing: not a repository, or no git.
 */
export async function readGitTree(
  top: string,
  run: ChildRunner = captureProcess,
): Promise<GitTree | null> {
  const status = await runGit(top, STATUS_ARGS, run)
  if (!answered(status)) return null
  const { head, changes } = parseStatus(status.stdout)
  return { top, head: head !== undefined && SHA1_COMMIT.test(head) ? head : null, changes }
}

/**
 * The provenance a deploy of the Project records (SDK `deploymentCommit`): `HEAD`, and whether
 * anything differs from it anywhere in the working tree. Null before the first commit or for a
 * repository whose commits are not SHA-1.
 */
export function commitOf(tree: GitTree): { commit: string; dirty: boolean } | null {
  return tree.head === null ? null : { commit: tree.head, dirty: tree.changes.length > 0 }
}
