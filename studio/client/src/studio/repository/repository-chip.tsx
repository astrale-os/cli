/**
 * The header's repository chip: at every level, whether the folder the Studio reads is a git
 * repository and what is checked out there. Its mark says the state at a glance; opened, it reads
 * the folder in full and, where the folder is no repository, offers to make it one.
 */

import { useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useRepository } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import { RepositoryFacts } from './repository-facts'
import { RepositoryMark } from './repository-mark'
import { chipLabel, chipSentence, repositoryStanding } from './words'

export function RepositoryChip() {
  const { data: repository } = useRepository()
  const [open, setOpen] = useState(false)
  // nothing is said before the folder is read: no state is guessed
  if (!repository) return null
  const standing = repositoryStanding(repository)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="repository-chip"
          data-repository={standing}
          aria-label={chipSentence(repository)}
          title={chipSentence(repository)}
          className={cn(
            'inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-lg pl-[3px] pr-2 text-[12px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            open && 'bg-accent',
          )}
        >
          <RepositoryMark standing={standing} />
          <span
            data-repository-label=""
            className={cn(
              'max-w-40 truncate max-xl:sr-only',
              repository.git === null
                ? 'font-medium text-muted-foreground'
                : 'font-mono font-medium',
            )}
          >
            {chipLabel(repository)}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        data-testid="repository-popover"
        className="w-[22rem] overflow-y-auto p-3.5"
      >
        <RepositoryFacts repository={repository} />
      </PopoverContent>
    </Popover>
  )
}
