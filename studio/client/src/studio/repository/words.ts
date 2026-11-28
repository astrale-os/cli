/**
 * The Workspace's folder and its repository, in the words the header's chip, its popover and the
 * Workspace page read: what branch, how far from its upstream, what differs from `HEAD`, which
 * other working trees exist; and a Domain's line, "0.8.4 + 3 commits · uncommitted changes".
 * Pure: every function takes what the server read and returns words.
 */

import type { RepositoryState, WorkspaceRepository, Worktree } from '@shared/contracts/repository'
import type { DomainStanding } from '@shared/contracts/versions'

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** A commit as a reader tells it apart: its first seven characters. */
export const shortCommit = (commit: string) => commit.slice(0, 7)

/** A folder's own name: the last part of its path. */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.at(-1) ?? path
}

/** How the folder reads at a glance: the three states its mark draws. */
export type RepositoryStanding = 'clean' | 'changed' | 'none'

export function repositoryStanding(repository: WorkspaceRepository): RepositoryStanding {
  if (repository.git === null) return 'none'
  return repository.git.changed > 0 ? 'changed' : 'clean'
}

/** What is checked out: the branch, a commit `HEAD` is detached at, or a branch with no commit yet. */
export function checkedOut(state: Pick<RepositoryState, 'branch' | 'head'>): string {
  if (state.branch !== undefined) return state.branch
  return state.head === undefined ? 'no commit yet' : `detached at ${shortCommit(state.head)}`
}

/** The checkout crumb's label: what is checked out, or that there is no repository. */
export function checkoutLabel(repository: WorkspaceRepository): string {
  if (repository.git !== null) return checkedOut(repository.git)
  return repository.absent === 'git-unavailable' ? 'git not found' : 'no repository'
}

/** What the checkout crumb says in one sentence, for a reader who cannot see its mark. */
export function checkoutSentence(repository: WorkspaceRepository): string {
  const { git } = repository
  if (git === null)
    return repository.absent === 'git-unavailable'
      ? 'git did not answer on this machine'
      : 'Not a git repository'
  return `Checked out: ${checkedOut(git)}, ${changedWords(git.changed)}`
}

/**
 * The browser tab's title: what is read, then which checkout, then the repository — so several
 * Studios open on the working trees of one repository are told apart by their tabs.
 * `issues.astrale.ai · main — shop`; at the Workspace level, `shop · main`.
 */
export function tabTitle(repository: WorkspaceRepository | undefined, reading?: string): string {
  if (repository === undefined) return reading ?? 'Domain Studio'
  const name = repositoryName(repository)
  const checkout = repository.git === null ? undefined : checkedOut(repository.git)
  if (reading === undefined) return checkout === undefined ? name : `${name} · ${checkout}`
  return checkout === undefined ? `${reading} — ${name}` : `${reading} · ${checkout} — ${name}`
}

/** `clean`, `1 uncommitted file`, `12 uncommitted files`. */
export function changedWords(changed: number): string {
  return changed === 0 ? 'clean' : `${counted(changed, 'uncommitted file')}`
}

/** Where the branch stands against the one it tracks, for a reader who cannot see the arrows. */
export function upstreamWords(state: Pick<RepositoryState, 'upstream'>): string | undefined {
  const { upstream } = state
  if (upstream === undefined) return undefined
  if (upstream.ahead === 0 && upstream.behind === 0) return `level with ${upstream.name}`
  const parts = [
    ...(upstream.ahead > 0 ? [`${counted(upstream.ahead, 'commit')} ahead of`] : []),
    ...(upstream.behind > 0 ? [`${counted(upstream.behind, 'commit')} behind`] : []),
  ]
  return `${parts.join(', ')} ${upstream.name}`
}

/**
 * What the folder is called: its repository's name, else its own. It is what the header's first
 * crumb reads; the branch beside it tells one working tree of the repository from another.
 */
export function repositoryName(repository: WorkspaceRepository): string {
  const { git } = repository
  if (git === null) return folderName(repository.root)
  // a linked worktree is a working tree of its repository: the main one's folder names it
  const main = git.worktrees.find((tree) => tree.main)
  return folderName(main?.path ?? git.top)
}

/**
 * A path short enough for one line: its start, an ellipsis, and as many of its last folders as
 * fit in `max` characters; the last one always, whatever its length.
 * `~/Documents/astrale/cli/studio/e2e/fixture` → `~/…/studio/e2e/fixture`.
 */
export function trimPath(path: string, max = 36): string {
  if (path.length <= max) return path
  const parts = path.split('/')
  const head = parts[0] === '~' ? '~/…' : '/…'
  const kept: string[] = []
  for (let at = parts.length - 1; at > 0; at--) {
    const next = [parts[at]!, ...kept]
    if (kept.length > 0 && `${head}/${next.join('/')}`.length > max) break
    kept.unshift(parts[at]!)
  }
  return `${head}/${kept.join('/')}`
}

/** The folder another working tree holds for this Workspace: the same folder under its top. */
export function folderIn(tree: Pick<Worktree, 'path'>, state: Pick<RepositoryState, 'within'>) {
  return state.within === '' ? tree.path : `${tree.path}/${state.within}`
}

/** Whether the folder stands in a linked worktree, not the repository's main working tree. */
export function isLinkedWorktree(state: Pick<RepositoryState, 'worktrees'>): boolean {
  return state.worktrees.some((tree) => tree.current && !tree.main)
}

/**
 * A Domain's line: the last published version, the commits made since that touch its folder, and
 * whether its folder differs from `HEAD`. None outside a repository.
 *
 * - `0.8.4`, `0.8.4 + 3 commits`, `0.8.4 + 3 commits · uncommitted changes`
 * - `0.8.4 · published from another line` when `HEAD` does not descend from its commit
 * - `not published`, `not published · uncommitted changes`
 * - `uncommitted changes` alone where the registry could not be read: nothing is said of a
 *   version nobody read
 */
export function sinceLine(
  standing: Pick<DomainStanding, 'since' | 'latest' | 'index'>,
): string | undefined {
  const { since, latest } = standing
  if (since === undefined) return undefined
  const base =
    latest === undefined
      ? standing.index.status === 'ok'
        ? 'not published'
        : undefined
      : since.elsewhere
        ? `${latest.version} · published from another line`
        : since.commits !== undefined && since.commits > 0
          ? `${latest.version} + ${counted(since.commits, 'commit')}`
          : latest.version
  if (since.changed === 0) return base
  return base === undefined ? 'uncommitted changes' : `${base} · uncommitted changes`
}
