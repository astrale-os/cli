/**
 * The header's first crumb: the folder the Studio reads, by its repository's name, with its git
 * mark and what is checked out. The name opens the Workspace level; the branch beside it opens
 * the folder in full: its path, its branch and changes, its working trees, another folder to
 * open. Until the folder is read, the crumb says "Workspace" and offers nothing more.
 */

import { ChevronsUpDown } from 'lucide-react'
import { useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useRepository } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import { RepositoryFacts } from './repository-facts'
import { RepositoryMark } from './repository-mark'
import { chipLabel, chipSentence, repositoryName, repositoryStanding } from './words'

const TRIGGER =
  'inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[13px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

export function WorkspaceCrumb({
  current,
  onOpenWorkspace,
}: {
  /** the Workspace level is the one on screen */
  current: boolean
  onOpenWorkspace: () => void
}) {
  const { data: repository } = useRepository()
  const [open, setOpen] = useState(false)
  const name = (
    <>
      {repository && (
        <RepositoryMark standing={repositoryStanding(repository)} className="h-5 w-5" />
      )}
      <span className="max-w-44 truncate">
        {repository ? repositoryName(repository) : 'Workspace'}
      </span>
    </>
  )
  return (
    <span className="flex min-w-0 shrink-0 items-center">
      {current ? (
        <span
          aria-current="page"
          data-testid="level-workspace"
          className="inline-flex h-7 min-w-0 items-center gap-1.5 px-1.5 text-[13px] font-semibold text-foreground"
        >
          {name}
        </span>
      ) : (
        <button
          type="button"
          data-testid="level-workspace"
          title="Open the Workspace"
          onClick={onOpenWorkspace}
          className={cn(TRIGGER, 'font-medium text-muted-foreground hover:text-foreground')}
        >
          {name}
        </button>
      )}
      {repository && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="repository-chip"
              data-repository={repositoryStanding(repository)}
              aria-label={chipSentence(repository)}
              title={chipSentence(repository)}
              className={cn(TRIGGER, '-ml-1 gap-1 text-muted-foreground', open && 'bg-accent')}
            >
              <span
                data-repository-label=""
                className={cn(
                  'max-w-36 truncate text-[12px] max-xl:sr-only',
                  repository.git !== null && 'font-mono',
                )}
              >
                {chipLabel(repository)}
              </span>
              <ChevronsUpDown aria-hidden className="h-3.5 w-3.5 shrink-0" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="bottom"
            align="start"
            data-testid="repository-popover"
            className="w-[21rem] overflow-y-auto p-3"
          >
            <RepositoryFacts repository={repository} />
          </PopoverContent>
        </Popover>
      )}
    </span>
  )
}
