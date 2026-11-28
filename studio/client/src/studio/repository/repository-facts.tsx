/**
 * The folder the Studio reads, in full: its path (copied, or left for another folder), what is
 * checked out and how it stands against its upstream, what is uncommitted, and the repository's
 * working trees, each one a folder to open. Where the folder is no repository, the one action
 * that makes it one. Shared by the header crumb's selector and the Workspace page.
 */

import type { RepositoryState, WorkspaceRepository, Worktree } from '@shared/contracts/repository'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Check, Copy, FolderOpen, GitBranch, GitBranchPlus } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { api, qk } from '@/lib/api'
import { invalidateRefreshed } from '@/lib/domain-queries'
import { startAgainAtWorkspace } from '@/lib/reopen'
import { cn } from '@/lib/utils'

import {
  changedWords,
  checkedOut,
  folderIn,
  folderName,
  shortCommit,
  trimPath,
  upstreamWords,
} from './words'

const ICON_BUTTON =
  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

/** One fact: a quiet label, then what it is. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 text-[12.5px] leading-relaxed">
      <span className="w-16 shrink-0 text-[11.5px] text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  )
}

/**
 * Opening another folder: the Studio reads its Domains from then on. The page is read again from
 * its Workspace level, since nothing on screen belongs to the folder being left.
 */
function useOpenFolder() {
  const [error, setError] = useState<string>()
  const open = useMutation({
    mutationFn: api.openWorkspace,
    onMutate: () => setError(undefined),
    onSuccess: (result) => {
      if (!result.ok) {
        setError(result.error)
        return
      }
      startAgainAtWorkspace()
    },
    onError: (failure) => setError(failure instanceof Error ? failure.message : String(failure)),
  })
  return { open: (path: string) => open.mutate(path), opening: open.isPending, error }
}

export function RepositoryFacts({ repository }: { repository: WorkspaceRepository }) {
  const { git } = repository
  const folder = useOpenFolder()
  return (
    <div className="space-y-3" data-repository-facts={git === null ? 'none' : 'git'}>
      <FolderPath repository={repository} folder={folder} />
      {git === null ? (
        <NoRepository repository={repository} />
      ) : (
        <>
          <div className="space-y-1">
            <Row label="Branch">
              <span data-repository-branch="" className="font-mono text-[12px] font-medium">
                {checkedOut(git)}
              </span>
              {git.head === undefined ? (
                <span className="text-muted-foreground"> · no commit yet</span>
              ) : (
                git.branch !== undefined && (
                  <span className="font-mono text-[11.5px] text-muted-foreground">
                    {' '}
                    {shortCommit(git.head)}
                  </span>
                )
              )}
              {git.upstream && <UpstreamMark state={git} />}
            </Row>
            <Row label="Changes">
              <span
                data-repository-changed={git.changed}
                className={cn(git.changed > 0 && 'font-medium text-warning')}
              >
                {changedWords(git.changed)}
              </span>
            </Row>
            {git.within !== '' && (
              <Row label="Folder">
                <span data-repository-within="" className="break-all font-mono text-[11.5px]">
                  {git.within}
                </span>
              </Row>
            )}
          </div>
          {git.worktrees.length > 1 && (
            <Worktrees state={git} onOpen={folder.open} opening={folder.opening} />
          )}
        </>
      )}
    </div>
  )
}

/** The folder's path on one line, with what a reader does with it: copy it, or open another. */
function FolderPath({
  repository,
  folder,
}: {
  repository: WorkspaceRepository
  folder: ReturnType<typeof useOpenFolder>
}) {
  const [copied, setCopied] = useState(false)
  const [asking, setAsking] = useState(false)
  const [path, setPath] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(repository.root)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('The path could not be copied')
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (path.trim() !== '') folder.open(path)
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1">
        <span
          data-repository-root={repository.root}
          title={repository.root}
          className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground"
        >
          {trimPath(repository.display)}
        </span>
        <button
          type="button"
          data-action="copy-path"
          aria-label="Copy the folder's path"
          title="Copy the folder's path"
          onClick={() => void copy()}
          className={ICON_BUTTON}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-success" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          data-action="open-folder"
          aria-label="Open another folder"
          aria-expanded={asking}
          title="Open another folder"
          onClick={() => setAsking((shown) => !shown)}
          className={cn(ICON_BUTTON, asking && 'bg-accent text-foreground')}
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </div>
      {asking && (
        <form onSubmit={submit} className="flex items-center gap-1.5" data-open-folder="">
          <input
            autoFocus
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder="~/path/to/another/folder"
            aria-label="The folder to open"
            spellCheck={false}
            autoComplete="off"
            className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 font-mono text-[11.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          <Button type="submit" size="xs" disabled={folder.opening || path.trim() === ''}>
            {folder.opening ? 'Opening…' : 'Open'}
          </Button>
        </form>
      )}
      {folder.error !== undefined && (
        <p
          data-open-error=""
          role="alert"
          className="text-[11.5px] leading-relaxed text-destructive"
        >
          {folder.error}
        </p>
      )}
    </div>
  )
}

/** How far the branch is from the one it tracks: arrows and counts, said in words on hover. */
function UpstreamMark({ state }: { state: Pick<RepositoryState, 'upstream'> }) {
  const upstream = state.upstream!
  return (
    <span
      data-repository-upstream=""
      title={upstreamWords(state)}
      className="ml-2 inline-flex items-center gap-1 align-baseline font-mono text-[11.5px] text-muted-foreground"
    >
      {upstream.ahead > 0 && (
        <span className="inline-flex items-center text-foreground">
          <ArrowUp aria-hidden className="h-3 w-3" />
          {upstream.ahead}
        </span>
      )}
      {upstream.behind > 0 && (
        <span className="inline-flex items-center text-foreground">
          <ArrowDown aria-hidden className="h-3 w-3" />
          {upstream.behind}
        </span>
      )}
      {upstream.name}
    </span>
  )
}

/** The repository's working trees: this one marked, each other one a folder to open. */
function Worktrees({
  state,
  onOpen,
  opening,
}: {
  state: RepositoryState
  onOpen: (path: string) => void
  opening: boolean
}) {
  return (
    <div className="space-y-1 border-t border-border/60 pt-2.5" data-repository-worktrees="">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Working trees <span className="font-normal tabular-nums">{state.worktrees.length}</span>
      </div>
      <ul className="max-h-52 space-y-0.5 overflow-y-auto">
        {state.worktrees.map((tree) => (
          <li key={tree.path}>
            <WorktreeRow
              tree={tree}
              disabled={opening}
              onOpen={() => onOpen(folderIn(tree, state))}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

function WorktreeRow({
  tree,
  disabled,
  onOpen,
}: {
  tree: Worktree
  disabled: boolean
  onOpen: () => void
}) {
  const content = (
    <>
      <GitBranch
        aria-hidden
        className={cn(
          'h-3 w-3 shrink-0 self-center',
          tree.current ? 'text-success' : 'text-muted-foreground',
        )}
      />
      <span
        className={cn('min-w-0 truncate font-mono text-[12px]', tree.current && 'font-semibold')}
      >
        {checkedOut(tree)}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">
        {folderName(tree.path)}
      </span>
      {tree.current ? (
        <Check aria-label="open here" className="h-3.5 w-3.5 shrink-0 self-center text-primary" />
      ) : (
        <span className="shrink-0 text-[11px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          Open
        </span>
      )}
    </>
  )
  const row = 'flex w-full items-baseline gap-2 rounded-md px-1.5 py-1 text-left text-[12.5px]'
  return tree.current ? (
    <div
      data-worktree={tree.path}
      data-current=""
      title={tree.path}
      className={cn(row, 'bg-accent/70')}
    >
      {content}
    </div>
  ) : (
    <button
      type="button"
      data-worktree={tree.path}
      title={`Open ${tree.path}`}
      disabled={disabled}
      onClick={onOpen}
      className={cn(
        row,
        'group transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60',
      )}
    >
      {content}
    </button>
  )
}

/** A folder that is no repository: the action that makes it one. */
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
        git did not answer on this machine.
      </p>
    )
  return (
    <div className="space-y-2" data-repository-absent="not-a-repository">
      <p className="text-[12.5px] leading-relaxed">
        Not a git repository: changes are not tracked.
      </p>
      <Button
        size="sm"
        data-action="init-repository"
        disabled={init.isPending}
        title="Runs git init here and ignores the Studio's cache in .gitignore. Nothing is committed."
        onClick={() => init.mutate()}
      >
        <GitBranchPlus />
        {init.isPending ? 'Initializing…' : 'Initialize a repository'}
      </Button>
    </div>
  )
}
