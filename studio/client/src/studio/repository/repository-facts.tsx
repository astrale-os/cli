/**
 * The folder the Studio reads, as two readings. `FolderFacts`: which folder it is — its path,
 * copied, and another folder to open. `CheckoutFacts`: what is checked out there — its branch
 * against its upstream, what is uncommitted, the repository's working trees, each one a folder to
 * open; where the folder is no repository, the one action that makes it one. The header's two
 * crumbs open one each, in full; the Project page reads both (`RepositoryFacts`), compact: the
 * commit on hover, the working trees folded.
 */

import type { RepositoryState, WorkspaceRepository, Worktree } from '@shared/contracts/repository'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  FolderOpen,
  GitBranch,
  GitBranchPlus,
  SquareArrowOutUpRight,
} from 'lucide-react'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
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
export function useOpenFolder() {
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

/**
 * What a reader does with the folder: choose another through the system's own dialog and open
 * it, copy its path, show it in the file manager. Where the machine offers no dialog (`typing`),
 * the reader types the path instead.
 */
export function useFolderActions(repository: WorkspaceRepository) {
  const folder = useOpenFolder()
  const [typing, setTyping] = useState(false)
  const [copied, setCopied] = useState(false)
  const pick = useMutation({
    mutationFn: api.pickFolder,
    onSuccess: (picked) => {
      if (picked.status === 'picked') folder.open(picked.path)
      else if (picked.status === 'unavailable') setTyping(true)
    },
    onError: () => setTyping(true),
  })
  const reveal = useMutation({
    mutationFn: api.revealFolder,
    onSuccess: (shown) => {
      if (!shown.ok) toast.error('The folder could not be shown', { description: shown.error })
    },
    onError: (failure) =>
      toast.error('The folder could not be shown', {
        description: failure instanceof Error ? failure.message : String(failure),
      }),
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(repository.root)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('The path could not be copied')
    }
  }
  return {
    /** opens the system's dialog; the folder chosen is opened */
    choose: () => pick.mutate(),
    /** the dialog is open, on the Studio's machine */
    choosing: pick.isPending,
    open: folder.open,
    opening: folder.opening,
    error: folder.error,
    typing,
    copy: () => void copy(),
    copied,
    reveal: () => reveal.mutate(),
  }
}

/** What the system calls showing a folder in its file manager. */
export function revealLabel(platform = navigator.platform): string {
  if (/mac/i.test(platform)) return 'Reveal in Finder'
  return /win/i.test(platform) ? 'Show in File Explorer' : 'Show in the file manager'
}

/** The path a reader types where the machine offers no folder dialog. */
export function PathField({
  onOpen,
  opening,
}: {
  onOpen: (path: string) => void
  opening: boolean
}) {
  const [path, setPath] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (path.trim() !== '') onOpen(path)
  }
  return (
    <form onSubmit={submit} className="flex items-center gap-1.5" data-open-folder="">
      <input
        autoFocus
        value={path}
        onChange={(event) => setPath(event.target.value)}
        placeholder="~/path/to/folder"
        aria-label="The folder to open"
        spellCheck={false}
        autoComplete="off"
        className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 font-mono text-[11.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      />
      <Button type="submit" size="xs" disabled={opening || path.trim() === ''}>
        {opening ? 'Opening…' : 'Open'}
      </Button>
    </form>
  )
}

/** Both readings, one under the other, compact. */
export function RepositoryFacts({ repository }: { repository: WorkspaceRepository }) {
  return (
    <div className="space-y-3">
      <FolderFacts repository={repository} />
      <CheckoutFacts repository={repository} compact />
    </div>
  )
}

/**
 * What is checked out in the folder, or that it is no repository. Compact, the commit is read on
 * hover and the working trees once opened.
 */
export function CheckoutFacts({
  repository,
  compact = false,
}: {
  repository: WorkspaceRepository
  compact?: boolean
}) {
  const { git } = repository
  const folder = useOpenFolder()
  if (git === null)
    return (
      <div data-repository-facts="none">
        <NoRepository repository={repository} />
      </div>
    )
  return (
    <div className="space-y-3" data-repository-facts="git">
      <div className="space-y-1">
        <Row label="Branch">
          <span
            data-repository-branch=""
            title={
              compact && git.head !== undefined && git.branch !== undefined
                ? `${git.branch} at ${shortCommit(git.head)}`
                : undefined
            }
            className="font-mono text-[12px] font-medium"
          >
            {checkedOut(git)}
          </span>
          {git.head === undefined ? (
            <span className="text-muted-foreground"> · no commit yet</span>
          ) : (
            !compact &&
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
      </div>
      {git.worktrees.length > 1 && (
        <Worktrees state={git} folded={compact} onOpen={folder.open} opening={folder.opening} />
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

/**
 * Which folder is read, on the Workspace page: its path on one line, with what a reader does
 * with it — copy it, show it in the file manager, open another folder.
 */
export function FolderFacts({ repository }: { repository: WorkspaceRepository }) {
  const actions = useFolderActions(repository)
  return (
    <div className="space-y-1.5" data-folder-facts="">
      <div className="flex items-center gap-1">
        <span
          data-repository-root={repository.root}
          title={repository.root}
          className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground"
        >
          {trimPath(repository.display, 44)}
        </span>
        <button
          type="button"
          data-action="copy-path"
          aria-label="Copy the path"
          title="Copy the path"
          onClick={actions.copy}
          className={ICON_BUTTON}
        >
          {actions.copied ? (
            <Check className="h-3.5 w-3.5 text-success" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          data-action="reveal-folder"
          aria-label={revealLabel()}
          title={revealLabel()}
          onClick={actions.reveal}
          className={ICON_BUTTON}
        >
          <SquareArrowOutUpRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          data-action="open-folder"
          aria-label="Open Folder…"
          title="Open Folder…"
          disabled={actions.choosing || actions.opening}
          onClick={actions.choose}
          className={ICON_BUTTON}
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </div>
      {actions.typing && <PathField onOpen={actions.open} opening={actions.opening} />}
      {actions.error !== undefined && (
        <p
          data-open-error=""
          role="alert"
          className="text-[11.5px] leading-relaxed text-destructive"
        >
          {actions.error}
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

/**
 * The repository's working trees: this one marked, each other one a folder to open. `folded`, they
 * are listed once their heading is opened.
 */
function Worktrees({
  state,
  folded,
  onOpen,
  opening,
}: {
  state: RepositoryState
  folded: boolean
  onOpen: (path: string) => void
  opening: boolean
}) {
  const [open, setOpen] = useState(!folded)
  const id = useId()
  const heading = (
    <>
      Working trees <span className="font-normal tabular-nums">{state.worktrees.length}</span>
    </>
  )
  return (
    <div className="space-y-1 border-t border-border/60 pt-2.5" data-repository-worktrees="">
      {folded ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
          className="flex items-center gap-1 rounded-sm text-[11px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {heading}
          <ChevronRight
            aria-hidden
            className={cn('h-3 w-3 transition-transform', open && 'rotate-90')}
          />
        </button>
      ) : (
        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {heading}
        </div>
      )}
      {open && <WorktreeList id={id} state={state} onOpen={onOpen} opening={opening} />}
    </div>
  )
}

function WorktreeList({
  id,
  state,
  onOpen,
  opening,
}: {
  id: string
  state: RepositoryState
  onOpen: (path: string) => void
  opening: boolean
}) {
  return (
    <ul id={id} className="max-h-52 space-y-0.5 overflow-y-auto">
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
