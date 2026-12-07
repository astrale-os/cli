/**
 * One repository of the Project, as its label opens on it: the branch it is on and how it stands,
 * what the agent made of bringing it current, and what the person can do. Update where a
 * fast-forward brings it current, Resolve with agent where a merge does, and switch its branch on a
 * clean tree. The push is always the person's.
 */

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from '@astrale-os/ui/command'
import {
  REFUSAL_WORDS,
  type RepositoryResolution,
  type RepositoryStanding,
} from '@shared/contracts/repositories'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Command as CommandPrimitive } from 'cmdk'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  CircleAlert,
  CircleCheck,
  GitBranch,
  GitMerge,
  Loader2,
  Lock,
  Search,
  Sparkles,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Freshness } from '@/components/repository-freshness'
import { Button } from '@/components/ui/button'
import { api, qk, refusalOf } from '@/lib/api'
import { useChatMutations } from '@/lib/chats'
import { useUI } from '@/lib/store'
import { cn } from '@/lib/utils'

export function RepositoryDetails({
  standing,
  onBack,
  onAgent,
}: {
  standing: RepositoryStanding
  /** with several repositories: back to their list */
  onBack?: () => void
  /** the agent's chat is opened: the popover gives way to it */
  onAgent: () => void
}) {
  const queryClient = useQueryClient()
  const setPanelTab = useUI((state) => state.setPanelTab)
  const { select } = useChatMutations()
  const [refusal, setRefusal] = useState<string>()

  const openChat = (chatId: string) =>
    select.mutate(chatId, {
      onSuccess: () => {
        setPanelTab('agent')
        onAgent()
      },
    })
  const update = useMutation({
    mutationFn: api.updateRepositories,
    onSuccess: (repositories) => queryClient.setQueryData(qk.repositories, repositories),
    onError: (error) => toast.error(refusalOf(error)),
  })
  const resolve = useMutation({
    mutationFn: () => api.resolveRepository(standing.name),
    onMutate: () => setRefusal(undefined),
    onSuccess: (repositories) => {
      queryClient.setQueryData(qk.repositories, repositories)
      // the Studio opened the agent's chat and made it the active one: show it at work
      void queryClient.invalidateQueries({ queryKey: qk.chats })
      void queryClient.invalidateQueries({ queryKey: qk.agent() })
      setPanelTab('agent')
      onAgent()
    },
    onError: (error) => setRefusal(refusalOf(error)),
  })

  const running = standing.resolution?.status === 'running'
  return (
    <div
      className="flex min-h-0 flex-col gap-3"
      data-testid="repository-details"
      data-name={standing.name}
    >
      <div className="flex items-center gap-1.5">
        {onBack && (
          <button
            type="button"
            aria-label="Repositories"
            onClick={onBack}
            className="-ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}
        <span className="min-w-0 flex-1 truncate text-body font-semibold">{standing.name}</span>
      </div>

      <div className="flex items-center gap-2 text-body" data-testid="repository-standing">
        <GitBranch aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-semibold">{standing.branch ?? 'detached'}</span>
        <span className="flex items-center gap-2 text-label">
          <Freshness standing={standing} resolving={false} />
          {standing.state !== 'behind' && standing.behind !== undefined && (
            <Count glyph="behind" count={standing.behind} />
          )}
          {standing.ahead !== undefined && <Count glyph="ahead" count={standing.ahead} />}
        </span>
      </div>

      {standing.resolution && <Resolution resolution={standing.resolution} onOpen={openChat} />}

      {(standing.need === 'behind' || (standing.resolvable && !running)) && (
        <div className="space-y-1.5">
          {standing.need === 'behind' && (
            <Button
              size="sm"
              className="w-full"
              disabled={update.isPending}
              onClick={() => update.mutate()}
            >
              Update
            </Button>
          )}
          {standing.resolvable && !running && (
            <Button
              size="sm"
              variant={standing.need === 'behind' ? 'outline' : 'default'}
              className="w-full"
              disabled={resolve.isPending}
              onClick={() => resolve.mutate()}
            >
              {resolve.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Resolve with agent
            </Button>
          )}
          {refusal && <Refused word={refusal} testId="resolve-refusal" />}
        </div>
      )}

      <Branches name={standing.name} />
    </div>
  )
}

function Count({ glyph, count }: { glyph: 'behind' | 'ahead'; count: number }) {
  const Glyph = glyph === 'behind' ? ArrowDown : ArrowUp
  return (
    <span
      className="inline-flex items-center font-semibold text-muted-foreground"
      aria-label={`${count} ${glyph}`}
    >
      <Glyph aria-hidden className="h-3.5 w-3.5" strokeWidth={2.5} />
      {count}
    </span>
  )
}

function Refused({ word, testId }: { word: string; testId: string }) {
  return (
    <p
      className="flex items-center gap-1.5 text-label font-semibold text-warning"
      data-testid={testId}
    >
      <CircleAlert aria-hidden className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 truncate">{word}</span>
    </p>
  )
}

const CHECKS = {
  passed: { word: 'Checks pass', tone: 'text-success', Glyph: CircleCheck },
  failed: { word: 'Checks fail', tone: 'text-warning', Glyph: CircleAlert },
  'not-run': { word: 'Checks not run', tone: 'text-muted-foreground', Glyph: CircleAlert },
} as const

/** What the agent made of bringing the repository current: running, merged, or not. */
function Resolution({
  resolution,
  onOpen,
}: {
  resolution: RepositoryResolution
  onOpen: (chatId: string) => void
}) {
  const open = (
    <Button
      size="sm"
      variant="ghost"
      className="h-6 shrink-0 px-2 text-label"
      onClick={() => onOpen(resolution.chatId)}
    >
      Open chat
    </Button>
  )
  return (
    <div
      className="space-y-1.5 rounded-md border border-border bg-muted/40 p-2"
      data-testid="repository-resolution"
      data-status={resolution.status}
    >
      <div className="flex items-center gap-1.5 text-body font-semibold">
        {resolution.status === 'running' && (
          <>
            <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
            <span className="flex-1">Agent resolving</span>
          </>
        )}
        {resolution.status === 'resolved' && (
          <>
            <GitMerge aria-hidden className="h-3.5 w-3.5 shrink-0 text-success" />
            <span className="flex-1">Merged</span>
          </>
        )}
        {resolution.status === 'unresolved' && (
          <>
            <CircleAlert aria-hidden className="h-3.5 w-3.5 shrink-0 text-warning" />
            <span className="flex-1">Not resolved</span>
          </>
        )}
        {open}
      </div>
      {resolution.status === 'resolved' && <Merged resolution={resolution} />}
    </div>
  )
}

function Merged({ resolution }: { resolution: RepositoryResolution }) {
  const files = resolution.files ?? []
  const more = (resolution.fileCount ?? files.length) - files.length
  const checks = resolution.checks ? CHECKS[resolution.checks] : undefined
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label">
        <span className="text-muted-foreground" data-testid="resolution-files">
          {resolution.fileCount ?? files.length} file
          {(resolution.fileCount ?? files.length) === 1 ? '' : 's'}
        </span>
        {checks && (
          <span
            className={cn('inline-flex items-center gap-1 font-semibold', checks.tone)}
            data-testid="resolution-checks"
          >
            <checks.Glyph aria-hidden className="h-3.5 w-3.5" />
            {checks.word}
          </span>
        )}
        <span
          className="inline-flex items-center gap-1 text-muted-foreground"
          data-testid="resolution-push"
        >
          <ArrowUp aria-hidden className="h-3.5 w-3.5" />
          {resolution.pushed ? 'Pushed' : 'Push when ready'}
        </span>
      </div>
      {files.length > 0 && (
        <ul className="space-y-0.5 font-mono text-meta text-muted-foreground">
          {files.map((file) => (
            <li key={file} className="truncate" title={file}>
              {file}
            </li>
          ))}
          {more > 0 && <li>+{more}</li>}
        </ul>
      )}
    </>
  )
}

/** The repository's branches, to switch to: its own, then its remote's, under a search line that
 *  takes the keys from the moment the list shows. Typing filters, arrows move, Enter switches;
 *  Escape empties the search before it closes the popover. */
function Branches({ name }: { name: string }) {
  const queryClient = useQueryClient()
  const [refusal, setRefusal] = useState<string>()
  const [search, setSearch] = useState('')
  // the branch the keys are on, the current one until they move
  const [active, setActive] = useState<string>()
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const { data } = useQuery({
    queryKey: qk.repositoryBranches(name),
    queryFn: () => api.repositoryBranches(name),
    // read each time the list opens: what holds a switch off comes and goes with the tree
    staleTime: 0,
  })
  const change = useMutation({
    mutationFn: (branch: string) => api.switchRepository(name, branch),
    onMutate: () => setRefusal(undefined),
    onSuccess: (repositories) => {
      setSearch('')
      queryClient.setQueryData(qk.repositories, repositories)
      void queryClient.invalidateQueries({ queryKey: qk.repositoryBranches(name) })
    },
    onError: (error) => setRefusal(refusalOf(error)),
  })

  useEffect(() => field.current?.focus({ preventScroll: true }), [])
  // Typed anywhere in the popover, a key goes to the search; Escape empties the search before it
  // closes the popover. Captured on the window, ahead of the popover's own Escape and the Studio's
  // single-key shortcuts.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      const popover = list.current?.closest('[role="dialog"]') ?? list.current
      if (event.isComposing || !popover?.contains(target)) return
      if (event.key === 'Escape' && search) {
        setSearch('')
      } else if (
        event.key.trim().length === 1 &&
        !(event.metaKey || event.ctrlKey || event.altKey) &&
        !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
        !target.isContentEditable
      ) {
        setSearch((typed) => typed + event.key)
      } else return
      event.preventDefault()
      event.stopPropagation()
      field.current?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [search])

  const local = data?.local ?? []
  const remote = data?.remote ?? []
  const blocked = data?.blocked
  const disabled = blocked !== undefined || change.isPending
  const item = (branch: string) => (
    <CommandItem
      key={branch}
      value={branch}
      title={branch}
      disabled={disabled}
      data-checked={branch === data?.current}
      data-testid="branch-item"
      onSelect={() => {
        if (branch !== data?.current) change.mutate(branch)
      }}
      className="h-6 snap-start rounded-md px-1.5 py-0 text-body font-medium data-selected:bg-accent"
    >
      <BranchName name={branch} />
    </CommandItem>
  )

  return (
    <div className="flex min-h-0 flex-col gap-1.5" data-testid="repository-branches">
      {refusal && <Refused word={refusal} testId="switch-refusal" />}
      <Command
        ref={list}
        label="Search branches"
        loop
        value={active ?? data?.current ?? ''}
        onValueChange={setActive}
        className="-mx-1.5 size-auto min-h-0 rounded-none! bg-transparent p-0"
      >
        {/* a field's fill, no border, as wide as the rows: `muted` all but vanishes on the dark
            popover, so it takes the input's tint, as the package's own command input does */}
        <div
          data-testid="branch-search"
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-input/30 px-1.5"
        >
          <Search aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <CommandPrimitive.Input
            ref={field}
            value={search}
            onValueChange={setSearch}
            placeholder="Search branches"
            className="min-w-0 flex-1 bg-transparent text-label font-semibold outline-none placeholder:font-medium placeholder:text-muted-foreground"
          />
          {change.isPending && (
            <Loader2 aria-hidden className="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />
          )}
          {blocked && (
            <span
              className="inline-flex shrink-0 items-center gap-1 text-label font-semibold text-muted-foreground"
              data-testid="branches-blocked"
            >
              <Lock aria-hidden className="h-3 w-3" />
              {REFUSAL_WORDS[blocked]}
            </span>
          )}
        </div>
        {/* Headings and rows share one height; the list stops at a heading and eight rows and snaps
            to rows as it scrolls, so at its full height its edge falls between two rows. */}
        <CommandList className="max-h-54 min-h-0 snap-y snap-mandatory scroll-py-0 scroll-pt-6">
          {data && (
            <CommandEmpty className="flex h-6 items-center px-1.5 py-0 text-left text-body text-muted-foreground">
              None
            </CommandEmpty>
          )}
          {local.length > 0 && (
            <CommandGroup heading={<span className="text-meta">Local</span>} className={GROUP}>
              {local.map(item)}
            </CommandGroup>
          )}
          {remote.length > 0 && (
            <CommandGroup heading={<span className="text-meta">Remote</span>} className={GROUP}>
              {remote.map(item)}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </div>
  )
}

/** A group's heading, a row's height, stays in view while its branches scroll under it. (Its size
 *  is set on the words: given here, the package's class merge would take `text-meta` for a
 *  colour.) */
const GROUP =
  'overflow-visible p-0 **:[[cmdk-group-heading]]:sticky **:[[cmdk-group-heading]]:top-0 **:[[cmdk-group-heading]]:z-[1] **:[[cmdk-group-heading]]:flex **:[[cmdk-group-heading]]:h-6 **:[[cmdk-group-heading]]:items-end **:[[cmdk-group-heading]]:bg-popover **:[[cmdk-group-heading]]:px-1.5 **:[[cmdk-group-heading]]:py-1 **:[[cmdk-group-heading]]:font-semibold'

/** A long name loses its middle, never its end: its last word stays whole after the ellipsis, so
 *  branches that share a beginning still read apart. The row's tooltip says it whole. */
function BranchName({ name }: { name: string }) {
  const end = keptEnd(name)
  return (
    <span className="flex min-w-0 flex-1">
      <span className="truncate">{name.slice(0, end)}</span>
      <span className="shrink-0">{name.slice(end)}</span>
    </span>
  )
}

/** Where a name's kept end begins: at a separator among its last characters. */
function keptEnd(name: string): number {
  const from = Math.max(0, name.length - KEPT)
  const separator = name.slice(from).search(/[-/_.]/)
  return separator === -1 ? from : from + separator
}

/** The most of a name's end kept whole when it is cut. */
const KEPT = 16
