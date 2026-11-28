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

/** The chip's label: what is checked out, or that there is no repository. */
export function chipLabel(repository: WorkspaceRepository): string {
  if (repository.git !== null) return checkedOut(repository.git)
  return repository.absent === 'git-unavailable' ? 'git not found' : 'No repository'
}

/** What the mark and its chip say in one sentence, for a reader who cannot see them. */
export function chipSentence(repository: WorkspaceRepository): string {
  const { git } = repository
  if (git === null)
    return repository.absent === 'git-unavailable'
      ? 'git did not answer on this machine'
      : 'This folder is not a git repository'
  return `git repository, ${checkedOut(git)}, ${changedWords(git.changed, git.head !== undefined)}`
}

/**
 * `clean`, `1 file differs from HEAD`, `12 files differ from HEAD`; before the first commit there
 * is no `HEAD` to differ from: `nothing to commit`, `3 files to commit`.
 */
export function changedWords(changed: number, committed = true): string {
  if (!committed)
    return changed === 0 ? 'nothing to commit' : `${counted(changed, 'file')} to commit`
  return changed === 0
    ? 'clean'
    : `${counted(changed, 'file')} ${changed === 1 ? 'differs' : 'differ'} from HEAD`
}

/** Where the branch stands against the one it tracks; none when it tracks nothing. */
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

/** Where the Workspace's folder is in its repository: the top itself, or a folder inside it. */
export function withinWords(state: Pick<RepositoryState, 'top' | 'within'>): string {
  return state.within === ''
    ? 'the top of the repository'
    : `${state.within}/ in ${folderName(state.top)}`
}

/** Whether the folder stands in a linked worktree, not the repository's main working tree. */
export function isLinkedWorktree(state: Pick<RepositoryState, 'worktrees'>): boolean {
  return state.worktrees.some((tree) => tree.current && !tree.main)
}

/** What a working tree of the list is, after its branch: `this folder`, `main working tree`, both. */
export function worktreeRole(tree: Worktree): string | undefined {
  const roles = [
    ...(tree.current ? ['this folder'] : []),
    ...(tree.main ? ['main working tree'] : []),
  ]
  return roles.length > 0 ? roles.join(' · ') : undefined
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
