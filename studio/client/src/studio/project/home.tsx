/**
 * The Projects home, the one page for choosing a Project. With one open, it leads with it: its
 * Domains' icons, how many, and how many are to publish; then the folders opened lately, by name
 * and place: the Studio reads one Project at a time, so what they hold is said once one is opened.
 * A Studio launched with no Project open (`NoProjectHome`) is the same page, with nothing to lead
 * with: the folders opened lately, and Open Folder…. Opening one starts the page again from it.
 */

import type { StudioEvent } from '@shared/contracts/runtime'

import { useQuery } from '@tanstack/react-query'
import { FolderOpen, Plus } from 'lucide-react'
import { useMemo } from 'react'

import { HostTitlebar } from '@/components/host-chrome'
import { Surface } from '@/components/studio-kit'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { api, qk } from '@/lib/api'
import { useRepository } from '@/lib/hooks'
import { useOnScreen } from '@/lib/notices'
import { startAgainAtWorkspace } from '@/lib/reopen'
import { useEventStream } from '@/lib/sse'

import { DomainIcon } from '../domain-icon'
import { PathField, useChooseFolder } from '../repository/repository-facts'
import { repositoryName } from '../repository/words'
import { domainIconsOf, originOf } from '../workspace/facts'
import { counted } from '../workspace/words'
import { candidatesOf } from './draft'
import { StateWord } from './parts'
import { useProjectView } from './store'
import { useProjectFacts } from './use-project'

/** How many Domain icons a Project's row shows before it only counts them. */
const ICONS_SHOWN = 8

/** Why New Project is offered and not available. */
export const NEW_PROJECT_UNAVAILABLE =
  "Not available yet: create the Project's folder, then open it here."

/** The Project open, as the home's first row. */
interface Current {
  root: string
  name: string
  display: string
  domains: readonly string[]
  toPublish: number
  icons: ReadonlyMap<string, string>
}

/** The Projects home of a Studio with a Project open. */
export function ProjectsHome() {
  const { data: repository } = useRepository()
  useOnScreen({ level: 'workspace' })
  return repository ? <OpenHome key={repository.root} repository={repository} /> : null
}

/**
 * What the Projects home with no Project open does with an event: start again on the Project that
 * another page, or the app around this one, opened. A `hello` opens each connection to the
 * stream: what was opened while the page was not listening, before it subscribed or while it
 * reconnected, is read from the launch then, since the stream replays nothing.
 */
export function reopenOnProject(
  event: StudioEvent,
  readLaunch: () => Promise<{ project: string | null }> = api.launch,
  reopen: () => void = startAgainAtWorkspace,
): void {
  if (event.type === 'folder') reopen()
  else if (event.type === 'hello')
    void readLaunch()
      .then((launch) => {
        if (launch.project !== null) reopen()
      })
      .catch(() => {})
}

/** The Projects home of a Studio launched with no Project open: its whole page. */
export function NoProjectHome() {
  useEventStream((event: StudioEvent) => reopenOnProject(event))
  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-full flex-col bg-canvas">
        <HostTitlebar inFlow />
        <div className="min-h-0 flex-1">
          <Projects />
        </div>
      </div>
    </TooltipProvider>
  )
}

function OpenHome({
  repository,
}: {
  repository: NonNullable<ReturnType<typeof useRepository>['data']>
}) {
  const { domains } = useProjectFacts()
  const icons = useMemo(() => domainIconsOf(domains), [domains])
  return (
    <Projects
      current={{
        root: repository.root,
        name: repositoryName(repository),
        display: repository.display,
        domains: domains.map(originOf),
        toPublish: candidatesOf(domains).length,
        icons,
      }}
    />
  )
}

function Projects({ current }: { current?: Current }) {
  const { data: recent = [] } = useQuery({ queryKey: qk.recentFolders, queryFn: api.recentFolders })
  const folder = useChooseFolder()
  const busy = folder.choosing || folder.opening
  const others = recent.filter((entry) => entry.root !== current?.root)
  // whichever folder opens, the page starts again on it, not here
  const open = (root: string) => {
    useProjectView.getState().setHome(false)
    folder.open(root)
  }

  return (
    <div
      className="h-full w-full overflow-y-auto bg-canvas"
      data-testid="projects-home"
      {...(current ? {} : { 'data-no-project': '' })}
    >
      <div className="mx-auto max-w-2xl space-y-5 px-6 pb-24 pt-10">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-[18px] font-semibold tracking-tight">Projects</h1>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={folder.choose}
            data-action="open-folder"
          >
            <FolderOpen />
            {folder.choosing ? 'Choosing…' : folder.opening ? 'Opening…' : 'Open Folder…'}
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* a disabled button takes no pointer: the tooltip is its wrapper's */}
              <span tabIndex={0} className="inline-flex rounded-md" data-unavailable="new-project">
                <Button size="sm" disabled data-action="new-project">
                  <Plus />
                  New Project
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-64">
              {NEW_PROJECT_UNAVAILABLE}
            </TooltipContent>
          </Tooltip>
        </div>
        {!current && (
          <p className="text-[13px] text-muted-foreground">
            No Project open: open a folder that holds one to read its Domains.
          </p>
        )}
        {folder.typing && <PathField onOpen={open} opening={folder.opening} />}
        {folder.error !== undefined && (
          <p role="alert" data-open-error="" className="text-[12.5px] text-destructive">
            {folder.error}
          </p>
        )}
        {(current || others.length > 0) && (
          <Surface className="overflow-hidden">
            <ul className="divide-y">
              {current && (
                <li>
                  <button
                    type="button"
                    onClick={() => useProjectView.getState().setHome(false)}
                    title={current.display}
                    data-project={current.name}
                    className={ROW}
                  >
                    <span className="min-w-0 flex-1 space-y-1.5">
                      <span className="block truncate text-[14px] font-semibold">
                        {current.name}
                      </span>
                      <span className="flex items-center gap-1.5">
                        {current.domains.slice(0, ICONS_SHOWN).map((origin) => {
                          const svg = current.icons.get(origin)
                          return (
                            <DomainIcon
                              key={origin}
                              origin={origin}
                              {...(svg ? { svg } : {})}
                              className="h-4 w-4"
                            />
                          )
                        })}
                        <span className="ml-1 text-[12px] text-muted-foreground">
                          {counted(current.domains.length, 'Domain')}
                        </span>
                      </span>
                    </span>
                    {current.toPublish > 0 && (
                      <StateWord
                        badge={{
                          label: `${current.toPublish} to publish`,
                          tone: 'node',
                          dot: true,
                        }}
                      />
                    )}
                  </button>
                </li>
              )}
              {others.map((entry) => (
                <li key={entry.root}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => open(entry.root)}
                    title={entry.root}
                    data-project={entry.name}
                    data-recent-folder={entry.root}
                    className={ROW}
                  >
                    <span className="min-w-0 flex-1 space-y-1.5">
                      <span className="block truncate text-[14px] font-semibold">{entry.name}</span>
                      <span className="block truncate text-[12px] text-muted-foreground">
                        {entry.display}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Surface>
        )}
      </div>
    </div>
  )
}

const ROW =
  'flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 disabled:opacity-60'
