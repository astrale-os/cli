/**
 * The one way the Studio asks git: each command through the Studio's runner within
 * `GIT_TIMEOUT_MS`, and one reading of what `git status` prints. A folder git does not know, or a
 * machine without git, reads as no answer: nothing here throws, and nothing asks the person.
 */
import { existsSync } from 'node:fs'
import { delimiter, dirname, join, relative, resolve } from 'node:path'

import { captureProcess, type CapturedProcess, type ChildRunner } from '../process'

/** How long one git command may take; past it, it answers nothing. */
const GIT_TIMEOUT_MS = 15_000

/** Apple's git, on every Mac: it runs the git of the Command Line Tools or of Xcode. */
const APPLE_GIT = '/usr/bin/git'

/** What a machine without git answers. */
const NO_GIT: CapturedProcess = {
  exitCode: -1,
  stdout: '',
  stderr: '',
  timedOut: false,
  spawnError: 'no git',
}

/** Found once, the developer tools stay: no git command asks again. */
let tools = false

/** How one git command runs, past the Studio's defaults. */
export interface GitOptions {
  /** its deadline, `GIT_TIMEOUT_MS` when none */
  readonly timeoutMs?: number
  /** added to the environment it runs in */
  readonly env?: Record<string, string>
}

/** One git command run in `root`; none on a Mac whose git is only Apple's installer offer. */
export async function runGit(
  root: string,
  args: readonly string[],
  run: ChildRunner = captureProcess,
  options: GitOptions = {},
): Promise<CapturedProcess> {
  if (!tools) {
    const found = await developerTools()
    if (found === false) return NO_GIT
    tools = found === true
  }
  return run(['git', '-C', root, ...args], {
    timeoutMs: options.timeoutMs ?? GIT_TIMEOUT_MS,
    ...(options.env ? { env: options.env } : {}),
  })
}

/**
 * Whether the git on `path` can answer, where it is Apple's: on a Mac with neither the Command
 * Line Tools nor Xcode, `/usr/bin/git` answers nothing and opens the system's offer to install
 * them instead, unasked. Such a Mac has no git. `xcode-select -p` names the developer folder and
 * never offers anything. Null where git is not Apple's: nothing to ask.
 */
export async function developerTools(
  machine: { platform: string; path: string | undefined; exists: (path: string) => boolean } = {
    platform: process.platform,
    path: process.env.PATH,
    exists: existsSync,
  },
  run: ChildRunner = captureProcess,
): Promise<boolean | null> {
  if (machine.platform !== 'darwin') return null
  const git = (machine.path ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, 'git'))
    .find(machine.exists)
  if (git !== APPLE_GIT) return null
  const folder = await run(['/usr/bin/xcode-select', '-p'], { timeoutMs: GIT_TIMEOUT_MS })
  return answered(folder) && machine.exists(join(folder.stdout.trim(), 'usr/bin/git'))
}

/** Whether a git command answered: it ran, in time, and succeeded. */
export const answered = (result: CapturedProcess): boolean =>
  result.exitCode === 0 && !result.timedOut && !result.spawnError

/** A commit id in lower case: SHA-1, or SHA-256. */
const COMMIT = /^[0-9a-f]{40,64}$/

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
  /** `HEAD`'s commit; none before the first commit */
  readonly head?: string
  /** the branch `HEAD` is on; none when it is detached */
  readonly branch?: string
  /** commits `HEAD` has that the branch's own upstream has not; none when it tracks none */
  readonly unpushed?: number
  /**
   * Every change from `HEAD`, tracked or untracked (ignored files never count): its path relative
   * to the top of the working tree, an untracked directory's ending in `/`; a rename is its new
   * path and the one it had.
   */
  readonly changes: ReadonlyArray<readonly string[]>
}

/** The `git status` arguments `parseStatus` reads: porcelain v2, `HEAD` in a header, NUL-separated. */
const STATUS_ARGS = [
  'status',
  '--porcelain=v2',
  '--branch',
  '-z',
  '--untracked-files=normal',
] as const

/** What `git status --porcelain=v2 --branch -z` printed. */
export function parseStatus(printed: string): GitStatus {
  let head: string | undefined
  let branch: string | undefined
  let unpushed: number | undefined
  const changes: string[][] = []
  const entries = printed.split('\0')
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    if (entry.startsWith('# ')) {
      const oid = /^# branch\.oid (\S+)$/.exec(entry)?.[1]
      if (oid !== undefined && COMMIT.test(oid)) head = oid
      const name = /^# branch\.head (.+)$/.exec(entry)?.[1]
      if (name !== undefined && name !== '(detached)') branch = name
      const ahead = /^# branch\.ab \+(\d+) -\d+$/.exec(entry)?.[1]
      if (ahead !== undefined) unpushed = Number(ahead)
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
    ...(head === undefined ? {} : { head }),
    ...(branch === undefined ? {} : { branch }),
    ...(unpushed === undefined ? {} : { unpushed }),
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
