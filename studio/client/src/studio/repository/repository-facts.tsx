/**
 * The Workspace's folder and its repository, read in full: where the folder is, what is checked
 * out and how it stands against its upstream, what differs from `HEAD`, and the repository's
 * working trees. Where the folder is no repository, what that means and the one action that makes
 * it one. Shared by the header chip's popover and the Workspace page.
 */

import type { WorkspaceRepository, Worktree } from '@shared/contracts/repository'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, GitBranch, GitBranchPlus } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { api, qk } from '@/lib/api'
import { invalidateRefreshed } from '@/lib/domain-queries'
import { cn } from '@/lib/utils'

import {
  changedWords,
  checkedOut,
  folderName,
  isLinkedWorktree,
  shortCommit,
  upstreamWords,
  withinWords,
  worktreeRole,
} from './words'

/** One fact: a quiet label, then what it is. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 text-[12.5px] leading-relaxed">
      <span className="w-[4.75rem] shrink-0 text-[11.5px] text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  )
}

export function RepositoryFacts({ repository }: { repository: WorkspaceRepository }) {
  const { git } = repository
  return (
    <div className="space-y-2.5" data-repository-facts={git === null ? 'none' : 'git'}>
      <Row label="Folder">
        <span data-repository-root="" className="break-all font-mono text-[11.5px]">
          {repository.root}
        </span>
      </Row>
      {git === null ? (
        <NoRepository repository={repository} />
      ) : (
        <>
          <Row label="Repository">
            <span className="font-medium">{folderName(git.top)}</span>
            <span className="text-muted-foreground"> · this folder is {withinWords(git)}</span>
            {isLinkedWorktree(git) && (
              <span className="text-muted-foreground"> · a linked worktree</span>
            )}
          </Row>
          <Row label="Checked out">
            <span data-repository-branch="" className="font-mono text-[12px] font-medium">
              {checkedOut(git)}
            </span>
            {git.branch !== undefined && git.head !== undefined && (
              <span className="font-mono text-[11.5px] text-muted-foreground">
                {' '}
                {shortCommit(git.head)}
              </span>
            )}
            {git.branch !== undefined && git.head === undefined && (
              <span className="text-muted-foreground"> · no commit yet</span>
            )}
          </Row>
          {git.upstream && (
            <Row label="Upstream">
              <span className="inline-flex flex-wrap items-center gap-x-1.5">
                {git.upstream.ahead > 0 && (
                  <span className="inline-flex items-center font-mono text-[11.5px]">
                    <ArrowUp aria-hidden className="h-3 w-3" />
                    {git.upstream.ahead}
                  </span>
                )}
                {git.upstream.behind > 0 && (
                  <span className="inline-flex items-center font-mono text-[11.5px]">
                    <ArrowDown aria-hidden className="h-3 w-3" />
                    {git.upstream.behind}
                  </span>
                )}
                <span data-repository-upstream="">{upstreamWords(git)}</span>
              </span>
            </Row>
          )}
          <Row label="Working tree">
            <span
              data-repository-changed={git.changed}
              className={cn(git.changed > 0 && 'font-medium text-warning')}
            >
              {changedWords(git.changed, git.head !== undefined)}
            </span>
          </Row>
          {git.worktrees.length > 1 && <Worktrees worktrees={git.worktrees} />}
        </>
      )}
    </div>
  )
}

/** The repository's working trees: each one's branch, its folder, and which one this is. */
function Worktrees({ worktrees }: { worktrees: readonly Worktree[] }) {
  return (
    <div className="space-y-1 border-t border-border/60 pt-2.5" data-repository-worktrees="">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Working trees <span className="font-normal tabular-nums">{worktrees.length}</span>
      </div>
      <ul className="max-h-48 space-y-0.5 overflow-y-auto">
        {worktrees.map((tree) => (
          <li
            key={tree.path}
            data-worktree={tree.path}
            data-current={tree.current || undefined}
            title={tree.path}
            className={cn(
              'flex items-baseline gap-2 rounded-md px-1.5 py-1 text-[12.5px]',
              tree.current && 'bg-accent/70',
            )}
          >
            <GitBranch
              aria-hidden
              className={cn(
                'h-3 w-3 shrink-0 self-center',
                tree.current ? 'text-success' : 'text-muted-foreground',
              )}
            />
            <span
              className={cn(
                'min-w-0 truncate font-mono text-[12px]',
                tree.current && 'font-semibold',
              )}
            >
              {checkedOut(tree)}
            </span>
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">
              {folderName(tree.path)}
            </span>
            {worktreeRole(tree) && (
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {worktreeRole(tree)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A folder that is no repository: what that costs, and the action that makes it one. */
function NoRepository({ repository }: { repository: WorkspaceRepository }) {
  const queryClient = useQueryClient()
  const init = useMutation({
    mutationFn: api.initRepository,
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error('The repository was not initialized', { description: result.error })
        return
      }
      queryClient.setQueryData(qk.repository, result.repository)
      // every Domain's standing reads git
      invalidateRefreshed(queryClient, [])
      toast.success('This folder is now a git repository', {
        description: result.ignored
          ? 'The Studio’s cache is ignored in .gitignore. Nothing is committed yet.'
          : 'Nothing is committed yet.',
      })
    },
    onError: (error) =>
      toast.error('The repository was not initialized', {
        description: error instanceof Error ? error.message : String(error),
      }),
  })
  if (repository.absent === 'git-unavailable')
    return (
      <p data-repository-absent="git-unavailable" className="text-[12.5px] leading-relaxed">
        git did not answer on this machine, so the Studio cannot tell what changed here.
      </p>
    )
  return (
    <div className="space-y-2.5" data-repository-absent="not-a-repository">
      <p className="text-[12.5px] leading-relaxed">
        This folder is not a git repository: the Studio cannot tell what changed since a version,
        and a Publish records no commit.
      </p>
      <Button
        size="sm"
        data-action="init-repository"
        disabled={init.isPending}
        onClick={() => init.mutate()}
      >
        <GitBranchPlus />
        {init.isPending ? 'Initializing…' : 'Initialize a repository'}
      </Button>
      <p className="text-[11.5px] leading-relaxed text-muted-foreground">
        Runs <span className="font-mono">git init</span> here and ignores the Studio’s cache in{' '}
        <span className="font-mono">.gitignore</span>. Nothing is committed.
      </p>
    </div>
  )
}
