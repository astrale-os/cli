/**
 * The Project's repositories, in the bar: nothing while the Studio keeps them current by itself.
 * When keeping one current takes the person, one quiet mark says the worst of what it takes in a
 * word, and opens on the repositories involved, with Update when a fast-forward brings them
 * current.
 */

import { type RepositoryNeed, needWord, repositorySignal } from '@shared/contracts/repositories'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownToLine,
  CloudOff,
  FilePen,
  GitBranch,
  GitFork,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api, qk, refusalOf } from '@/lib/api'
import { useRepositories } from '@/lib/repositories'
import { cn } from '@/lib/utils'

const GLYPH: Record<RepositoryNeed, LucideIcon> = {
  diverged: GitFork,
  'local-changes': FilePen,
  'other-branch': GitBranch,
  behind: ArrowDownToLine,
  offline: CloudOff,
}

/** The dot's tone: what waits on the person, what Update does, and what only waits. */
const DOT: Record<RepositoryNeed, string> = {
  diverged: 'bg-warning',
  'local-changes': 'bg-warning',
  'other-branch': 'bg-warning',
  behind: 'bg-primary',
  offline: 'bg-muted-foreground/60',
}

export function RepositoriesSignal() {
  const { data } = useRepositories()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const update = useMutation({
    mutationFn: api.updateRepositories,
    onSuccess: (standing) => {
      queryClient.setQueryData(qk.repositories, standing)
      if (!repositorySignal(standing.repositories)) setOpen(false)
    },
    onError: (error) => toast.error(refusalOf(error)),
  })

  const signal = data ? repositorySignal(data.repositories) : undefined
  if (!signal) return null
  const Glyph = GLYPH[signal.need]

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={signal.word}
              data-testid="repositories-signal"
              data-need={signal.need}
              className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <Glyph className="h-4 w-4" />
              <span
                aria-hidden
                className={cn(
                  'absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ring-2 ring-card',
                  DOT[signal.need],
                )}
              />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{signal.word}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        side="bottom"
        className="w-64 space-y-2.5 p-3"
        data-testid="repositories-popover"
      >
        <div className="section-label">Repositories</div>
        <ul className="space-y-1">
          {signal.repositories.map((repository) => (
            <li
              key={repository.name}
              data-testid="repository-row"
              className="flex items-baseline justify-between gap-3 text-body"
            >
              <span className="min-w-0 truncate font-medium">{repository.name}</span>
              <span className="shrink-0 text-label text-muted-foreground">
                {needWord(repository)}
              </span>
            </li>
          ))}
        </ul>
        {signal.updatable && (
          <Button
            size="sm"
            className="w-full"
            disabled={update.isPending}
            onClick={() => update.mutate()}
          >
            Update
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
