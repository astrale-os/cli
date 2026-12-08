/**
 * The level breadcrumb: where the Studio reads, one meaning per element. Home opens the Project
 * overview, which names no Domain. The folder crumb names the Project and switches it
 * (`folder/crumbs.tsx`). The Domain crumb switches Domain, read at
 * the same level (at the Data level, on its Datasets page). A Publication's crumb names its origin
 * and version, read-only. Whether a Domain's code or its data is read is the Domain tabs'
 * (`domain-tabs.tsx`).
 */

import type { DomainSummary } from '@shared/contracts/project'

import { isReadOnlyDomainId } from '@shared/contracts/project'
import { publicationOf } from '@shared/contracts/versions'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronRight, ChevronsUpDown } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { AnchorButton } from '@/components/anchor'
import { DomainInstalledChip } from '@/components/instance-domains'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DomainPackageUpdates } from '@/components/updates-badge'
import { projectQueryOptions } from '@/lib/domain-queries'
import { useDomainSource, useFolder } from '@/lib/hooks'
import { useUI } from '@/lib/store'
import { anchorData, domainAnchorRef, targetSurface } from '@/lib/targets'
import { cn } from '@/lib/utils'

import { DomainIcon, useDomainIcon } from '../domain-icon'
import { FolderCrumb, HomeButton } from '../folder/crumbs'
import { tabTitle } from '../folder/words'
import { useProjectView } from '../project/store'
import { domainName } from '../project/words'
import { BehaviorUnknownChip } from './behavior-unknown'
import { type Crowding, FOLDER_CRUMB } from './fold'
import { PublicationCrumb } from './publication-crumb'

const TRIGGER =
  'inline-flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-body transition-colors hover:bg-accent'
const OPTION =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body hover:bg-accent'

export function LevelBreadcrumb({
  domains,
  domainId,
  crowding = 'spare',
  onDomainChange,
}: {
  domains: DomainSummary[]
  domainId?: string
  /** what else the bar holds: at the narrowest of a full bar the folder gives way (`fold.ts`) */
  crowding?: Crowding
  onDomainChange: (domainId: string) => void
}) {
  const atProject = useUI((s) => s.level === 'project')
  const openProject = useUI((s) => s.openProject)
  const home = useProjectView((s) => s.home)
  const setHome = useProjectView((s) => s.setHome)
  const domain = atProject ? undefined : domains.find((candidate) => candidate.id === domainId)
  // A Publication is no Domain of the Project: it has no installs, threads or updates.
  const publication = atProject || !domainId ? undefined : publicationOf(domainId)
  const { data: folder } = useFolder()
  // what the Domain runs is Live's: Build reads the code alone
  const source = useDomainSource()
  // the tab says what is read and in which Project: several Studios are told apart by it
  const reading = publication ? `${publication.origin} ${publication.version}` : domain?.origin
  useEffect(() => {
    document.title = tabTitle(folder, reading)
  }, [folder, reading])
  return (
    <nav
      aria-label="Level"
      data-testid="level-breadcrumb"
      {...targetSurface('bar')}
      className="flex min-w-0 items-center"
    >
      <HomeButton
        current={atProject && !home}
        onOpen={() => {
          setHome(false)
          openProject()
        }}
      />
      {folder && (
        <FolderCrumb
          folder={folder}
          home={home && atProject}
          className={atProject ? undefined : FOLDER_CRUMB[crowding]}
        />
      )}
      {publication && domainId && (
        <>
          <Separator />
          <PublicationCrumb domainId={domainId} publication={publication} domains={domains} />
        </>
      )}
      {domain && (
        <>
          <Separator />
          <DomainCrumb domains={domains} domain={domain} onDomainChange={onDomainChange} />
          {/* The Kernel has no installs, threads or package updates of its own. */}
          {!isReadOnlyDomainId(domain.id) && (
            <>
              {source.kind === 'live' && (
                <DomainInstalledChip instance={source.instance} origin={domain.origin} />
              )}
              <BehaviorUnknownChip domainId={domain.id} />
              <DomainPackageUpdates domainId={domain.id} origin={domain.origin} />
              <AnchorButton
                domainId={domain.id}
                anchorRef={{ ref: domainAnchorRef(domain.origin), kind: 'section' }}
                excerpt={domain.origin}
              />
            </>
          )}
        </>
      )}
    </nav>
  )
}

function Separator() {
  return <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
}

function Choice({
  current,
  onPick,
  title,
  children,
}: {
  current: boolean
  onPick: () => void
  title?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={current}
      onClick={onPick}
      title={title}
      className={cn(OPTION, current ? 'font-medium text-foreground' : 'text-muted-foreground')}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {current && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
    </button>
  )
}

function DomainCrumb({
  domains,
  domain,
  onDomainChange,
}: {
  domains: DomainSummary[]
  domain: DomainSummary
  onDomainChange: (domainId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const icon = useDomainIcon(domain.id)
  // the list draws each Domain by its icon, which the Project read holds: asked as it opens, once
  useQuery({ ...projectQueryOptions, enabled: open, staleTime: Number.POSITIVE_INFINITY })
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="level-domain"
          // targeting mode attaches a thread, or an Ask, to the whole Domain from here
          {...anchorData(domainAnchorRef(domain.origin), domain.origin, domain.id)}
          title={domain.origin}
          // the Domain's name is the last crumb to give way: a few letters of it always read
          className={cn(TRIGGER, 'min-w-18 font-semibold text-foreground')}
        >
          <DomainIcon {...(icon ? { svg: icon } : {})} className="h-[18px] w-[18px]" />
          <span className="truncate">{domainName(domain.origin)}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" role="menu" className="w-64 p-1">
        {domains.map((candidate) => (
          <Choice
            key={candidate.id}
            current={candidate.id === domain.id}
            onPick={() => {
              setOpen(false)
              if (candidate.id !== domain.id) onDomainChange(candidate.id)
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              <DomainChoiceIcon domainId={candidate.id} />
              <span className="truncate">{domainName(candidate.origin)}</span>
            </span>
          </Choice>
        ))}
      </PopoverContent>
    </Popover>
  )
}

/** A Domain's icon in the list of Domains: its own once the Studio has read it, else the filler. */
function DomainChoiceIcon({ domainId }: { domainId: string }) {
  const icon = useDomainIcon(domainId)
  return <DomainIcon {...(icon ? { svg: icon } : {})} className="h-4 w-4" />
}
