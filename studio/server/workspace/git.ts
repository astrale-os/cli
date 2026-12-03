/**
 * Best-effort workspace Git enrichment for change tracking. The fixtures are not
 * git repos, so EVERY function here degrades gracefully and NEVER throws. The
 * baseline (baseline.ts) is the primary tracker; git only enriches when present.
 */
import { existsSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

import { captureProcess, type ChildRunner } from '../process'

/** How long one git command may take; past it, it answers nothing. */
const GIT_TIMEOUT_MS = 15_000

/** Walk parent dirs looking for a `.git` entry (dir or file, to support worktrees/submodules). */
export function detectGit(root: string): { hasGit: boolean; gitRoot?: string } {
  let dir = resolve(root)
  while (true) {
    if (existsSync(resolve(dir, '.git'))) return { hasGit: true, gitRoot: dir }
    const parent = dirname(dir)
    if (parent === dir) return { hasGit: false }
    dir = parent
  }
}

/** One git command's stdout, through the Studio's runner; null when it did not succeed. */
async function git(gitRoot: string, args: string[]): Promise<string | null> {
  const run = await captureProcess(['git', '-C', gitRoot, ...args], { timeoutMs: GIT_TIMEOUT_MS })
  return run.exitCode === 0 && !run.timedOut && !run.spawnError ? run.stdout : null
}

/** `git diff` scoped to the schema dir. Returns stdout (possibly '') or null when there is no git. */
export async function gitDiff(root: string, schemaDirName: string): Promise<string | null> {
  const { hasGit, gitRoot } = detectGit(root)
  if (!hasGit || !gitRoot) return null
  // Path to the schema dir relative to the git root (forward-slashed for git).
  const rel = relative(gitRoot, resolve(root, schemaDirName)).split('\\').join('/')
  return git(gitRoot, ['diff', '--', rel || '.'])
}

/** A full SHA-1 commit in lower case, as a deployment record holds it. */
const COMMIT_SHA = /^[0-9a-f]{40}$/

/**
 * A working tree as one `git status` saw it: `HEAD`, and every change from it, tracked or
 * untracked (ignored files never count). A change is its path relative to `top`, an untracked
 * directory's ending in `/`; a rename is its new path and the one it had.
 */
export interface GitTree {
  readonly top: string
  /** Null before the first commit, or for a repository whose commits are not SHA-1. */
  readonly head: string | null
  readonly changes: ReadonlyArray<readonly string[]>
}

/**
 * The working tree whose root is `top` (`detectGit`), read with one git command. Null where git
 * answers nothing: not a repository, or no git.
 */
export async function readGitTree(
  top: string,
  run: ChildRunner = captureProcess,
): Promise<GitTree | null> {
  const status = await run(
    ['git', '-C', top, 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal'],
    { timeoutMs: GIT_TIMEOUT_MS },
  )
  if (status.exitCode !== 0 || status.timedOut || status.spawnError) return null
  let head: string | null = null
  const changes: string[][] = []
  const entries = status.stdout.split('\0')
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    const fields = entry.split(' ')
    // each kind has a fixed count of fields before its path, which may hold spaces
    const pathAfter = (count: number) => fields.slice(count).join(' ')
    if (entry.startsWith('# branch.oid ')) {
      const oid = entry.slice('# branch.oid '.length)
      head = COMMIT_SHA.test(oid) ? oid : null
    } else if (fields[0] === '1') changes.push([pathAfter(8)])
    // a rename's path is followed by the one it had, as an entry of its own
    else if (fields[0] === '2') changes.push([pathAfter(9), entries[(index += 1)] ?? ''])
    else if (fields[0] === 'u') changes.push([pathAfter(10)])
    else if (fields[0] === '?') changes.push([pathAfter(1)])
  }
  return { top, head, changes }
}

/**
 * The provenance a deploy of the Project records (SDK `deploymentCommit`): `HEAD`, and whether
 * anything differs from it anywhere in the working tree. Null before the first commit or for a
 * repository whose commits are not SHA-1.
 */
export function commitOf(tree: GitTree): { commit: string; dirty: boolean } | null {
  return tree.head === null ? null : { commit: tree.head, dirty: tree.changes.length > 0 }
}

/** The changes under the folder `root` of the tree: in it, or an untracked directory holding it. */
export function changedUnder(tree: GitTree, root: string): number {
  const folder = relative(tree.top, resolve(root)).split('\\').join('/')
  const holds = (path: string) =>
    folder === '' ||
    path === folder ||
    path.startsWith(`${folder}/`) ||
    (path.endsWith('/') && `${folder}/`.startsWith(path))
  return tree.changes.filter((paths) => paths.some(holds)).length
}

/**
 * How the Domain in `root` stands against `commit`, the commit its latest Publication records:
 * the commits made since that touch the Domain's folder, when `HEAD` descends from it; `elsewhere`
 * when it does not, or when this repository holds no such commit. Asked of a repository that has
 * a `HEAD` (`GitTree.head`); null for a `commit` that is not one, or when git answers nothing.
 */
export async function gitCommitsSince(
  root: string,
  commit: string,
  run: ChildRunner = captureProcess,
): Promise<{ commits: number } | 'elsewhere' | null> {
  if (!COMMIT_SHA.test(commit)) return null
  const descends = await run(['git', '-C', root, 'merge-base', '--is-ancestor', commit, 'HEAD'], {
    timeoutMs: GIT_TIMEOUT_MS,
  })
  if (descends.timedOut || descends.spawnError) return null
  // 1 says it is no ancestor; anything else but 0, that the repository does not hold the commit
  if (descends.exitCode !== 0) return 'elsewhere'
  const counted = await run(
    ['git', '-C', root, 'rev-list', '--count', `${commit}..HEAD`, '--', '.'],
    { timeoutMs: GIT_TIMEOUT_MS },
  )
  const count = counted.exitCode === 0 && !counted.timedOut ? counted.stdout.trim() : ''
  return /^\d+$/.test(count) ? { commits: Number(count) } : null
}
