/**
 * The Projects home: every Project on this machine, by name, with its Domains' icons, how many,
 * and how many are to publish. The open Project is real; the rest is `fixtures.ts`, until Studio
 * reads several Projects at once.
 */

import { useQuery } from '@tanstack/react-query'
import { FolderOpen, GitBranchPlus, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Surface } from '@/components/studio-kit'
import { Button } from '@/components/ui/button'
import { api, qk } from '@/lib/api'
import { useRepository } from '@/lib/hooks'
import { useOnScreen } from '@/lib/notices'

import { DomainIcon } from '../domain-icon'
import { PathField, useFolderActions } from '../repository/repository-facts'
import { repositoryName } from '../repository/words'
import { domainIconsOf, originOf } from '../workspace/facts'
import { counted } from '../workspace/words'
import { ConnectRepoDialog, NewProjectDialog, saidPrototype } from './dialogs'
import { candidatesOf } from './draft'
import { recentFacts, SAMPLE_PROJECTS } from './fixtures'
import { StateWord } from './parts'
import { useProjectView } from './store'
import { useProjectFacts } from './use-project'

/** How many Domain icons a Project's row shows before it only counts them. */
const ICONS_SHOWN = 8

interface Row {
  key: string
  name: string
  domains: readonly string[]
  toPublish: number
  title?: string
  open: () => void
}

export function ProjectsHome() {
  const { data: repository } = useRepository()
  useOnScreen({ level: 'workspace' })
  return repository ? <Home key={repository.root} repository={repository} /> : null
}

function Home({
  repository,
}: {
  repository: NonNullable<ReturnType<typeof useRepository>['data']>
}) {
  const { domains } = useProjectFacts()
  const icons = useMemo(() => domainIconsOf(domains), [domains])
  const { data: recent = [] } = useQuery({ queryKey: qk.recentFolders, queryFn: api.recentFolders })
  const setHome = useProjectView((state) => state.setHome)
  const folder = useFolderActions(repository)
  const [creating, setCreating] = useState(false)
  const [connecting, setConnecting] = useState(false)

  const rows: Row[] = [
    {
      key: repository.root,
      name: repositoryName(repository),
      domains: domains.map(originOf),
      toPublish: candidatesOf(domains).length,
      title: repository.display,
      open: () => setHome(false),
    },
    ...recent
      .filter((entry) => entry.root !== repository.root)
      .map((entry) => ({
        key: entry.root,
        name: entry.name,
        ...recentFacts(entry.root),
        title: entry.display,
        open: () => {
          setHome(false)
          folder.open(entry.root)
        },
      })),
    ...SAMPLE_PROJECTS.map((project) => ({
      key: `sample:${project.name}`,
      ...project,
      title: 'A sample Project',
      open: () => saidPrototype(`${project.name} is a sample Project`),
    })),
  ]

  return (
    <div className="h-full w-full overflow-y-auto bg-canvas" data-testid="projects-home">
      <div className="mx-auto max-w-2xl space-y-5 px-6 pb-24 pt-10">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-[18px] font-semibold tracking-tight">Projects</h1>
          <Button
            size="sm"
            variant="outline"
            disabled={folder.choosing || folder.opening}
            onClick={folder.choose}
            data-action="open-folder"
          >
            <FolderOpen />
            Open a folder
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConnecting(true)}
            data-action="connect-repo"
          >
            <GitBranchPlus />
            Connect a repo
          </Button>
          <Button size="sm" onClick={() => setCreating(true)} data-action="new-project">
            <Plus />
            New Project
          </Button>
        </div>
        {folder.typing && <PathField onOpen={folder.open} opening={folder.opening} />}
        {folder.error !== undefined && (
          <p role="alert" className="text-[12.5px] text-destructive">
            {folder.error}
          </p>
        )}
        <Surface className="overflow-hidden">
          <ul className="divide-y">
            {rows.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  onClick={row.open}
                  title={row.title}
                  data-project={row.name}
                  className="flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                >
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="block truncate text-[14px] font-semibold">{row.name}</span>
                    <span className="flex items-center gap-1.5">
                      {row.domains.slice(0, ICONS_SHOWN).map((origin) => {
                        const svg = icons.get(origin)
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
                        {counted(row.domains.length, 'Domain')}
                      </span>
                    </span>
                  </span>
                  {row.toPublish > 0 && (
                    <StateWord
                      badge={{ label: `${row.toPublish} to publish`, tone: 'node', dot: true }}
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </Surface>
      </div>
      <NewProjectDialog open={creating} onOpenChange={setCreating} />
      <ConnectRepoDialog open={connecting} onOpenChange={setConnecting} />
    </div>
  )
}
