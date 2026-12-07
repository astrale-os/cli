/**
 * The Project's repositories, in the bar: the branch each one is on and how it stands against its
 * remote's default branch, always. One quiet label says the worst of them (the branch, then a tick
 * when current, an arrow and a count when behind, `diverged`, `local changes`) and opens on them:
 * with several, each in a row, and on one, what can be done about it (`RepositoryDetails`).
 *
 * The Studio keeps them current by itself; the label is there so what it does is never hidden.
 */

import {
  type RepositoryStanding,
  repositoryLabel,
  standingWords,
  worstFirst,
} from '@shared/contracts/repositories'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { GitBranch } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { RepositoryDetails } from '@/components/repository-details'
import { Freshness } from '@/components/repository-freshness'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api, qk, refusalOf } from '@/lib/api'
import { useRepositories } from '@/lib/repositories'
import { cn } from '@/lib/utils'
import { BRANCH_NAME } from '@/studio/bar/fold'

/** What the label says, in words: its tooltip and its accessible name. */
const labelWords = (standing: RepositoryStanding, several: boolean): string =>
  several ? `${standing.name}: ${standingWords(standing)}` : standingWords(standing)

export function RepositoriesLabel() {
  const { data } = useRepositories()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  // with several, the one the popover opened on; none lists them all
  const [chosen, setChosen] = useState<string>()
  const update = useMutation({
    mutationFn: api.updateRepositories,
    onSuccess: (standing) => queryClient.setQueryData(qk.repositories, standing),
    onError: (error) => toast.error(refusalOf(error)),
  })

  const label = data ? repositoryLabel(data.repositories) : undefined
  if (!data || !label) return null
  const several = data.repositories.length > 1
  const { repository } = label
  const words = labelWords(repository, several)
  const shown = several
    ? data.repositories.find((one) => one.name === chosen)
    : data.repositories[0]

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        // opened, each repository's branches are read again: a tree changes between two looks
        if (next) void queryClient.invalidateQueries({ queryKey: qk.repositoryBranches() })
        else setChosen(undefined)
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={words}
              data-testid="repositories-label"
              data-state={repository.state ?? 'unknown'}
              data-resolving={label.resolving || undefined}
              className="inline-flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2 text-label text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <GitBranch aria-hidden className="h-3.5 w-3.5 shrink-0" />
              <span className={cn('max-w-40 truncate font-semibold text-foreground', BRANCH_NAME)}>
                {repository.branch ?? 'detached'}
              </span>
              <Freshness standing={repository} resolving={label.resolving} fold />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{words}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        side="bottom"
        // a column: on a short window, the branch list gives up its height before anything is cut
        className="flex w-80 flex-col p-3"
        data-testid="repositories-popover"
      >
        {shown ? (
          <RepositoryDetails
            key={shown.name}
            standing={shown}
            onBack={several ? () => setChosen(undefined) : undefined}
            onAgent={() => setOpen(false)}
          />
        ) : (
          <div className="space-y-2.5">
            <div className="section-label">Repositories</div>
            <ul className="-mx-1.5 space-y-0.5">
              {worstFirst(data.repositories).map((one) => (
                <li key={one.name}>
                  <button
                    type="button"
                    data-testid="repository-row"
                    data-state={one.state ?? 'unknown'}
                    onClick={() => setChosen(one.name)}
                    className="flex w-full items-center gap-3 rounded-md px-1.5 py-1 text-left text-body transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span className="min-w-0 flex-1 truncate font-semibold">{one.name}</span>
                    <span className="flex min-w-0 items-center gap-1.5 text-label text-muted-foreground">
                      <GitBranch aria-hidden className="h-3 w-3 shrink-0" />
                      <span className="max-w-28 truncate">{one.branch ?? 'detached'}</span>
                      <Freshness standing={one} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {label.updatable && (
              <Button
                size="sm"
                className="w-full"
                disabled={update.isPending}
                onClick={() => update.mutate()}
              >
                Update
              </Button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
