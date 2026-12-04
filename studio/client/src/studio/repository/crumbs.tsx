/**
 * The header's first two elements, one meaning each. Home: the Project overview, under the
 * Astrale symbol. The folder crumb: which repository is read, quiet, since it rarely changes;
 * opened, a menu: the folder with copy and reveal, Open Folder…, the folders read lately. What is
 * checked out there is the Project page's to say (`RepositoryFacts`).
 */

import type { WorkspaceRepository } from '@shared/contracts/repository'

import { AstraleMark } from '@astrale-os/ui/brand'
import { ChevronsUpDown } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

import { FolderMenu } from './folder-menu'
import { repositoryName } from './words'

const TRIGGER =
  'inline-flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-[13px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

/** Home: the Project overview. Lit when that is what is on screen. */
export function HomeButton({ current, onOpen }: { current: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-testid="level-workspace"
      aria-label="Project overview"
      aria-current={current ? 'page' : undefined}
      title="Project overview"
      onClick={onOpen}
      className={cn(
        'grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        current
          ? 'bg-primary/12 text-primary'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <AstraleMark aria-hidden className="size-[18px]" />
    </button>
  )
}

/** A crumb that opens what it names, under it. */
function Crumb({
  testId,
  label,
  className,
  children,
  content,
  menu = false,
  ...rest
}: {
  testId: string
  label: string
  className?: string
  children: ReactNode
  content: (close: () => void) => ReactNode
  /** what it opens is a menu: its items reach its edges */
  menu?: boolean
} & Record<`data-${string}`, string | undefined>) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`${testId}-crumb`}
          aria-label={label}
          title={label}
          className={cn(TRIGGER, className, open && 'bg-accent')}
          {...rest}
        >
          {children}
          <ChevronsUpDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        data-testid={`${testId}-popover`}
        className={cn('w-[21rem] overflow-y-auto', menu ? 'p-1.5' : 'p-3')}
      >
        {content(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}

/** Which repository, or folder, is read. */
export function FolderCrumb({
  repository,
  home,
  className,
}: {
  repository: WorkspaceRepository
  /** every Project is on screen, not this one */
  home: boolean
  className?: string | undefined
}) {
  const name = home ? 'Projects' : repositoryName(repository)
  return (
    <Crumb
      testId="folder"
      label={home ? 'Projects' : `${name}: switch Project`}
      // on a narrow bar the folder's name is cut first: it takes only the room the crumbs after it
      // leave (as wide as its name, no wider), and they give theirs once it is down to its floor
      className={cn(
        'min-w-14 max-w-max shrink-0 grow basis-0 font-medium text-muted-foreground hover:text-foreground',
        className,
      )}
      menu
      content={(close) => <FolderMenu repository={repository} onClose={close} />}
    >
      <span data-folder-name="" className="max-w-40 truncate">
        {name}
      </span>
    </Crumb>
  )
}
