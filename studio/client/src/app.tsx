import type { DomainSummary } from '@shared/contracts/project'
import type { PublicationAddress } from '@shared/contracts/versions'

import { isReadOnlyDomainId } from '@shared/contracts/project'
import { BUILD_SOURCE } from '@shared/contracts/source'
import {
  publicationOf,
  publishedDomainId,
  REGISTRY_READ_LIMIT_MS,
} from '@shared/contracts/versions'
import { useMutation, usePrefetchQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessagesSquare, Plus, RefreshCw, Search, Settings } from 'lucide-react'
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'

import type { ProjectLevelProps } from '@/studio/project'

import { AgentSubmitButton } from '@/components/agent-activity'
import { AskLayer } from '@/components/ask-popover'
import { CommandPalette } from '@/components/command-palette'
import { CommentDraftPopover } from '@/components/comment-draft-popover'
import { CommentModeOverlay } from '@/components/comment-mode'
import { NewDomainDialog } from '@/components/create-domain'
import { dragRegion, titlebar } from '@/components/host-chrome'
import { RepositoriesLabel } from '@/components/repositories-label'
import { SettingsDialog } from '@/components/settings/dialog'
import { StudioRuntimeNotice } from '@/components/studio-runtime-notice'
import { Tour } from '@/components/tour'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { UpdatesBadge } from '@/components/updates-badge'
import { WorkPanel } from '@/components/work-panel'
import { useAgentLive, useAgentSnapshot } from '@/lib/agent'
import { api } from '@/lib/api'
import {
  bundleQueryOptions,
  invalidateRefreshed,
  projectQueryOptions,
  readPublicationAgain,
  remoteFailureOf,
} from '@/lib/domain-queries'
import { useDatasets, useDomainSource, useLiveInstanceName, useProjectDomains } from '@/lib/hooks'
import { OnScreen, useOnScreen } from '@/lib/notices'
import { useProjectUiSync } from '@/lib/project-ui'
import { useRepositoriesOnFocus } from '@/lib/repositories'
import { shownDomainId, useUI } from '@/lib/store'
import { useStudioEventSync } from '@/lib/studio-events'
import { useAddress } from '@/lib/use-address'
import { cn } from '@/lib/utils'
import { BUILD_TABS, DATA_TAB_SPECS, DomainTabs } from '@/studio/bar/domain-tabs'
import { ACTIONS_RULE, crowding } from '@/studio/bar/fold'
import { LevelBreadcrumb } from '@/studio/bar/level-breadcrumb'
import { chooseDatasetOf, openChosenDataset, switchToData } from '@/studio/data/entry'
import { loadDataLevel } from '@/studio/data/load'
import { datasetName } from '@/studio/data/model'
import { dataTabIn, type DatasetTab, isDataTab } from '@/studio/data/tabs'
import { DataWait } from '@/studio/data/wait'
import { DependencyBar } from '@/studio/dependencies/bar'
import { isLensId } from '@/studio/lenses/keys'
import { LiveAccess } from '@/studio/live/access/page'
import { LiveQuery } from '@/studio/live/finder-panel'
import { useViewerRelease } from '@/studio/live/viewer'
import { ProjectsHome } from '@/studio/project/home'
import {
  InstanceSelector,
  LIVE_SHORTCUT,
  LiveButton,
  ProjectLiveButton,
  toggleLive,
} from '@/studio/project/live-switch'
import { PublishButton } from '@/studio/project/publish'
import { Reading, RemoteNotice } from '@/studio/project/remote'
import { useShownReport } from '@/studio/project/shown'
import { useProjectView } from '@/studio/project/store'
import { domainName } from '@/studio/project/words'

const LazySchemaLevel = lazy(() =>
  import('./studio/schema-level').then(({ SchemaLevel }) => ({ default: SchemaLevel })),
)
const LazyDataLevel = lazy(() => loadDataLevel().then(({ DataLevel }) => ({ default: DataLevel })))
const LazyDatasetsPage = lazy(() =>
  loadDataLevel().then(({ DatasetsPage }) => ({ default: DatasetsPage })),
)
const LazyProjectLevel = lazy(() =>
  import('./studio/project/index').then(({ ProjectLevel }) => ({ default: ProjectLevel })),
)

/**
 * The Project level: every Domain, none of them read through a lens. The Project read starts
 * beside the level's code, not once it has loaded.
 */
function ProjectRouter(props: ProjectLevelProps) {
  usePrefetchQuery(projectQueryOptions)
  return (
    <Suspense
      fallback={
        <div className="h-full flex items-center justify-center text-muted-foreground">
          Loading the Project…
        </div>
      }
    >
      <LazyProjectLevel {...props} />
      <OnScreen place={{ level: 'project' }} />
    </Suspense>
  )
}

/**
 * What the Project's header offers: what Live acts on, then Live. The slot left of the button is
 * Publish while Live is off and the instance while it is on, so the button stays under the pointer.
 */
function ProjectActions() {
  const mode = useProjectView((s) => s.mode)
  return (
    <>
      <span className="mr-1 flex min-w-0 items-center">
        {mode === 'live' ? <InstanceSelector /> : <PublishButton />}
      </span>
      <ProjectLiveButton />
      <span className="mx-1 h-4 w-px shrink-0 bg-border" />
    </>
  )
}

/** The Schema level: one Domain read through the lens. */
function SchemaRouter({ domainId }: { domainId: string }) {
  return (
    <Suspense
      fallback={
        <div className="h-full flex items-center justify-center text-muted-foreground">
          Loading schema studio…
        </div>
      }
    >
      <LazySchemaLevel domainId={domainId} />
      <SchemaOnScreen domainId={domainId} />
    </Suspense>
  )
}

/** The Schema level is on screen once its code is in and its bundle has answered. */
function SchemaOnScreen({ domainId }: { domainId: string }) {
  const source = useDomainSource()
  const bundle = useQuery({ ...bundleQueryOptions(domainId, source), enabled: false })
  useOnScreen(bundle.isPending ? undefined : { level: 'domain', domainId })
  return null
}

/**
 * When the reader asked for the Data level of a Domain, for its Datasets page, or for another
 * dataset of it: the one clock its wait is said on.
 */
function useAskedAt(domainId: string, datasetPath: string | null): number {
  const [asked, setAsked] = useState(() => ({ domainId, datasetPath, at: Date.now() }))
  if (asked.domainId === domainId && asked.datasetPath === datasetPath) return asked.at
  const next = { domainId, datasetPath, at: Date.now() }
  setAsked(next)
  return next.at
}

/**
 * The Data level: one dataset of the Domain, named by its module, read through the lens. Named
 * or not, it mounts: a dataset that cannot be read says where and why.
 * Opened on no dataset, it is the Domain's Datasets page: each dataset it references, to open.
 * Switched to before the Domain's datasets are read, it waits on them, then opens the dataset
 * `openChosenDataset` chooses.
 * The level's code, the Domain's datasets and its Schema are asked for at once, none waiting on
 * another; until they answer, the wait says which dataset opens and what is being read.
 */
function DataRouter({
  domainId,
  origin,
  tab,
}: {
  domainId: string
  origin: string
  tab: DatasetTab
}) {
  const queryClient = useQueryClient()
  const datasetPath = useUI((s) => s.dataset)
  const choosing = useUI((s) => s.choosingDataset)
  const { data, isError } = useDatasets(domainId)
  const since = useAskedAt(domainId, datasetPath)
  const source = useDomainSource()
  useEffect(() => {
    void loadDataLevel()
    void queryClient.prefetchQuery(bundleQueryOptions(domainId, source))
  }, [domainId, queryClient, source])
  useEffect(() => {
    if (choosing && (data || isError)) openChosenDataset(domainId, data?.datasets)
  }, [choosing, data, domainId, isError])
  if (choosing)
    return (
      <DataWait
        since={since}
        dataset={`the data of ${domainName(origin)}`}
        reading={`Reading the datasets ${domainName(origin)} declares`}
      />
    )
  if (datasetPath === null)
    return (
      <Suspense
        fallback={
          <DataWait
            since={since}
            dataset={`the datasets of ${domainName(origin)}`}
            reading="Loading the Data level"
          />
        }
      >
        <LazyDatasetsPage domainId={domainId} origin={origin} since={since} />
      </Suspense>
    )
  return (
    <Suspense
      fallback={
        <DataWait
          since={since}
          dataset={datasetName(data?.datasets, datasetPath)}
          reading="Loading the Data level"
        />
      }
    >
      <LazyDataLevel
        domainId={domainId}
        origin={origin}
        datasetPath={datasetPath}
        tab={tab}
        since={since}
      />
    </Suspense>
  )
}

/**
 * A Publication at the Schema level. The registry answers first: while it is read, and when it
 * does not give the Publication, the page says which — never a blank canvas. Once read, the
 * Schema level draws it as it draws any Domain; its crumb says it is a Publication, read-only.
 */
function PublicationRouter({
  domainId,
  publication,
}: {
  domainId: string
  publication: PublicationAddress
}) {
  const queryClient = useQueryClient()
  const openProject = useUI((s) => s.openProject)
  const bundle = useQuery(bundleQueryOptions(domainId, BUILD_SOURCE))
  const what = `${publication.origin} ${publication.version}`
  if (bundle.isPending)
    return (
      <div
        data-publication-status="reading"
        className="mx-auto flex h-full max-w-xl items-center justify-center px-6"
      >
        <Reading
          limitMs={REGISTRY_READ_LIMIT_MS}
          what={`Publication ${what}`}
          onRetry={() => readPublicationAgain(queryClient, domainId)}
          skeleton={false}
        >
          Reading {what} from the registry…
        </Reading>
      </div>
    )
  if (bundle.isError) {
    const failure = remoteFailureOf(bundle.error) ?? {
      status: 'failed' as const,
      message: String(bundle.error),
    }
    return (
      <div className="h-full overflow-auto bg-canvas" data-publication-status={failure.status}>
        <OnScreen place={{ level: 'domain', domainId }} />
        <div className="mx-auto max-w-xl space-y-3 px-6 py-16">
          <p className="text-name font-medium">Publication {what}, read-only, could not be read.</p>
          <RemoteNotice
            failure={failure}
            what={what}
            onRetry={() => readPublicationAgain(queryClient, domainId)}
          />
          <button
            type="button"
            onClick={openProject}
            className="text-body text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            Back to the Project
          </button>
        </div>
      </div>
    )
  }
  return <SchemaRouter domainId={domainId} />
}

const PUBLICATION_NO_DATA = 'A published version carries no data'

/**
 * The Data level, asked of a Publication: a published bundle carries no dataset (Build), and is no
 * instance's data (Live).
 */
function PublicationWithoutData({ domainId }: { domainId: string }) {
  const openSchema = useUI((s) => s.openSchema)
  const live = useProjectView((s) => s.mode === 'live')
  useOnScreen({ level: 'data', domainId })
  return (
    <div
      data-publication-status="no-datasets"
      className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-name text-muted-foreground"
    >
      <p>{live ? PUBLICATION_NO_DATA : 'No datasets'}</p>
      <button
        type="button"
        onClick={openSchema}
        className="inline-flex h-8 items-center rounded-md border px-3 text-body font-medium text-foreground transition-colors hover:bg-accent"
      >
        Read its Schema
      </button>
    </div>
  )
}

/** A header action: icon only, its name and shortcut in the tooltip. */
function IconAction({
  label,
  shortcut,
  tour,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string
  shortcut?: string
  /** The tour's handle on this action — see `components/tour.tsx`. */
  tour?: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={active}
          data-tour={tour}
          disabled={disabled}
          onClick={onClick}
          className={cn(
            'inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-60',
            active
              ? 'bg-primary/10 text-primary'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut && <span className="ml-1.5 text-muted-foreground">{shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

export function App() {
  const queryClient = useQueryClient()
  const { data: domains } = useProjectDomains()
  const projectUiReady = useProjectUiSync()
  const level = useUI((s) => s.level)
  const atHome = useProjectView((s) => s.home) && level === 'project'
  const live = useProjectView((s) => s.mode === 'live')
  // back on the page, in Build, the Studio looks at the Project's repositories again
  useRepositoriesOnFocus(!atHome && !live)
  // what the page shows, for `astrale studio status`
  useShownReport(atHome)
  const sectionDomainId = useUI((s) => s.readerDomainId)
  const selectionDomainId = useUI((s) => s.selectionDomainId)
  const setSectionDomainId = useUI((s) => s.setReaderDomain)
  const setPaletteOpen = useUI((s) => s.setPaletteOpen)
  const setSettingsOpen = useUI((s) => s.setSettingsOpen)
  const commentMode = useUI((s) => s.commentMode)
  const panelOpen = useUI((s) => s.panelOpen)
  const panelSide = useUI((s) => s.panelSide)
  // the panel's composer is the way to the agent while it is open, and the bottom dock always
  // has one: only a closed side panel leaves Submit to agent in the bar
  const agentInBar = !atHome && !panelOpen && panelSide !== 'bottom'
  // in Live the bar also holds the instance it reads, once one is chosen
  const liveInstance = useLiveInstanceName()
  const crowd = crowding(live && liveInstance !== undefined, agentInBar)
  const toggleCommentMode = useUI((s) => s.toggleCommentMode)
  const toggleAskMode = useUI((s) => s.toggleAskMode)
  const clearSelection = useUI((s) => s.clearSelection)
  const openDomain = useUI((s) => s.openDomain)
  const lens = useUI((s) => s.lens)
  const setLens = useUI((s) => s.setLens)
  const dataTab = useUI((s) => s.dataTab)
  const setDataTab = useUI((s) => s.setDataTab)
  const setRun = useAgentLive((s) => s.setRun)
  const validIds = useMemo(() => new Set((domains ?? []).map((domain) => domain.id)), [domains])
  const scopedDomainId = shownDomainId(
    { readerDomainId: sectionDomainId, selectionDomainId },
    domains ?? [],
  )
  const publication =
    level !== 'project' && scopedDomainId ? publicationOf(scopedDomainId) : undefined
  const arrived = useAddress({ ready: projectUiReady, domains })
  const openPublished = useCallback(
    (origin: string, version: string) => openDomain(publishedDomainId(origin, version)),
    [openDomain],
  )
  const refreshDomains = useMutation({
    mutationFn: api.rebuildProject,
    onSuccess: ({ refreshed }) => {
      invalidateRefreshed(
        queryClient,
        (domains ?? []).map((domain) => domain.id),
      )
      toast.success(`${refreshed === 1 ? 'Domain' : 'Domains'} refreshed`)
    },
    onError: (error) => toast.error(`Could not refresh domains — ${String(error)}`),
  })

  // A concrete canvas selection hands its owner to the local readers. Their picker
  // can then diverge without creating a workspace-wide active-domain concept.
  useEffect(() => {
    if (selectionDomainId && validIds.has(selectionDomainId)) setSectionDomainId(selectionDomainId)
  }, [selectionDomainId, validIds, setSectionDomainId])

  const changeSectionDomain = (domainId: string) => {
    setSectionDomainId(domainId)
    clearSelection()
  }

  // Build reads the Domain's datasets, Live the instance: a tab the mode does not read gives way
  // to Access, and the Data level holds a dataset in Build alone
  const wasLive = useRef(live)
  useEffect(() => {
    const flipped = wasLive.current !== live
    wasLive.current = live
    if (level !== 'data') return
    const ui = useUI.getState()
    if (dataTabIn(dataTab, live) !== 'open') ui.setDataTab('access')
    if (!flipped || !scopedDomainId) return
    if (live) ui.openDataLevel(null)
    else chooseDatasetOf(scopedDomainId)
  }, [live, level, dataTab, scopedDomainId])

  // the Projects home is left by reading anything of a Project
  useEffect(() => {
    if (level !== 'project') useProjectView.getState().setHome(false)
  }, [level])

  useStudioEventSync()
  useViewerRelease()

  // keep the merge-forward agent store in sync with the authoritative snapshot —
  // recovers the terminal run state if an `agent-run` frame was ever missed.
  const { data: agentSnap } = useAgentSnapshot()
  useEffect(() => {
    if (agentSnap?.run) setRun(agentSnap.run)
  }, [agentSnap, setRun])

  // global hotkeys, all ignored while typing: C toggles comment mode, A toggles ask mode, L toggles
  // Live, a digit reads a tab of the Domain shown
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const tab = [...BUILD_TABS, ...DATA_TAB_SPECS].find((one) => one.shortcut === e.key)
      const key = e.key.toUpperCase()
      const ui = useUI.getState()
      if (key === 'C') {
        e.preventDefault()
        toggleCommentMode()
      } else if (key === 'A') {
        e.preventDefault()
        toggleAskMode()
      } else if (key === LIVE_SHORTCUT) {
        if (ui.level === 'project' && useProjectView.getState().home) return
        e.preventDefault()
        toggleLive()
      } else if (tab && ui.level !== 'project') {
        // a digit reads one tab of the Domain shown: a data one only where the mode reads it, never
        // on a Publication
        e.preventDefault()
        if (isLensId(tab.id)) setLens(tab.id)
        else if (
          isDataTab(tab.id) &&
          dataTabIn(tab.id, useProjectView.getState().mode === 'live') === 'open'
        ) {
          const shown = shownDomainId(ui, domains ?? [])
          if (!shown || publicationOf(shown)) return
          ui.setDataTab(tab.id)
          switchToData(shown)
        }
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [domains, toggleCommentMode, toggleAskMode, setLens])

  // a CLI or skills update is the Studio's, not a Domain's: asked through the Domain shown, else
  // through the Project's first
  const updatesDomain =
    domains?.find((domain) => domain.id === scopedDomainId) ??
    domains?.find((domain) => !isReadOnlyDomainId(domain.id))

  if (!domains || !projectUiReady || !arrived) {
    return (
      <div className="h-full flex items-center justify-center text-muted-foreground">
        Connecting to studio…
      </div>
    )
  }

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-full flex-col">
        {/* the bar is a container: as it narrows, its words give way to their glyphs
            (`studio/bar/fold.ts`) */}
        <header
          {...titlebar()}
          className="@container/bar flex h-12 shrink-0 items-center gap-2 border-b bg-card px-3"
        >
          {/* where you are: what is left once the tabs and the actions are whole, its names cut
              rather than run under them */}
          <div {...dragRegion()} className="flex min-w-0 flex-1 items-center overflow-x-clip">
            <LevelBreadcrumb
              domains={domains}
              domainId={scopedDomainId}
              crowding={crowd}
              onDomainChange={changeSectionDomain}
            />
          </div>

          {/* what you ask — of a Schema through its lenses, of a dataset through the Data
              level's tabs: the Project level has neither */}
          {level !== 'project' && (
            <DomainTabs
              active={level === 'data' ? dataTab : lens}
              live={live}
              liveUnavailable={publication ? PUBLICATION_NO_DATA : undefined}
              crowding={crowd}
              onPick={(id) => {
                if (isLensId(id)) setLens(id)
                else if (isDataTab(id) && scopedDomainId) {
                  setDataTab(id)
                  switchToData(scopedDomainId)
                }
              }}
            />
          )}

          {/* what you can do: as wide as the breadcrumb, so the tabs sit centred, but never
              narrower than its controls */}
          <div {...dragRegion()} className="flex min-w-max flex-1 items-center justify-end gap-1">
            <StudioRuntimeNotice />
            {/* the Project's repositories, in Build: the branch each is on and how it stands */}
            {!atHome && !live && <RepositoriesLabel />}
            {!atHome && updatesDomain && (
              <UpdatesBadge domainId={updatesDomain.id} domainPath={updatesDomain.path} />
            )}
            {level === 'project' && !atHome && <ProjectActions />}
            {level !== 'project' && scopedDomainId && (
              <>
                <InstanceSelector fold origin={originOf(domains ?? [], scopedDomainId)} />
                <LiveButton fold />
                <span className={cn('mx-1 h-4 w-px bg-border', ACTIONS_RULE[crowd])} />
              </>
            )}
            {!atHome && (
              <IconAction
                label="Refresh domains"
                disabled={refreshDomains.isPending}
                onClick={() => refreshDomains.mutate()}
              >
                <RefreshCw className={cn('h-4 w-4', refreshDomains.isPending && 'animate-spin')} />
              </IconAction>
            )}
            <IconAction label="Search" shortcut="⌘K" onClick={() => setPaletteOpen(true)}>
              <Search className="h-4 w-4" />
            </IconAction>
            {!atHome && (
              <IconAction
                label="Comment mode"
                shortcut="C"
                tour="comment"
                active={commentMode}
                onClick={() => toggleCommentMode()}
              >
                <MessagesSquare className="h-4 w-4" />
              </IconAction>
            )}
            {/* Settings are the studio's, not a domain's — the gear is always there. */}
            <IconAction label="Settings" onClick={() => setSettingsOpen(true)}>
              <Settings className="h-4 w-4" />
            </IconAction>
            {agentInBar && (
              <>
                <span className={cn('mx-1 h-4 w-px bg-border', ACTIONS_RULE[crowd])} />
                <span data-tour="agent" className="contents">
                  <AgentSubmitButton fold={level !== 'project'} />
                </span>
              </>
            )}
          </div>
        </header>

        <div
          className={cn(
            // the panel is rendered AFTER <main>, so a left dock reverses the row.
            // `relative` is what the bottom dock hangs off: it takes no room in here,
            // it floats over the view.
            'relative flex min-h-0 flex-1 flex-row',
            panelSide === 'left' && 'flex-row-reverse',
          )}
        >
          <main className="relative min-h-0 flex-1 overflow-hidden">
            {atHome ? (
              <ProjectsHome />
            ) : level === 'project' ? (
              <ProjectRouter onOpenDomain={openDomain} onOpenPublished={openPublished} />
            ) : publication && scopedDomainId ? (
              level === 'data' ? (
                <PublicationWithoutData domainId={scopedDomainId} />
              ) : (
                <PublicationRouter domainId={scopedDomainId} publication={publication} />
              )
            ) : level === 'data' && scopedDomainId && live ? (
              // in Live, Query explores the instance's own data, and Access what an identity may
              // do on it, from the open Domain
              dataTab === 'query' ? (
                <LiveQuery domainId={scopedDomainId} origin={originOf(domains, scopedDomainId)} />
              ) : (
                <LiveAccess domainId={scopedDomainId} origin={originOf(domains, scopedDomainId)} />
              )
            ) : level === 'data' && scopedDomainId && dataTab !== 'query' ? (
              <div className="flex h-full flex-col">
                {/* the Data level lists a Domain's datasets from its sources; reading them
                    takes its dependencies */}
                <DependencyBar domainId={scopedDomainId} lead="Reading sources only" />
                <div className="relative min-h-0 flex-1">
                  <DataRouter
                    domainId={scopedDomainId}
                    origin={originOf(domains, scopedDomainId)}
                    tab={dataTab}
                  />
                </div>
              </div>
            ) : scopedDomainId ? (
              <SchemaRouter domainId={scopedDomainId} />
            ) : (
              <EmptyProject />
            )}
          </main>
          {/* the agent works in one Project: the Projects home has none */}
          <div className={atHome ? 'hidden' : 'contents'}>
            <WorkPanel />
          </div>
        </div>
      </div>

      <CommandPalette />
      <CommentModeOverlay />
      <CommentDraftPopover />
      <AskLayer />
      <SettingsDialog />
      <NewDomainDialog />
      <Tour />
    </TooltipProvider>
  )
}

/** A Domain's origin, as the bar and its levels name it; its id when the Project lists none. */
function originOf(domains: readonly DomainSummary[], domainId: string): string {
  return domains.find((domain) => domain.id === domainId)?.origin ?? domainId
}

/**
 * Nothing to look at yet. A workspace with no domain in it has exactly one thing
 * to offer, and the Project page that normally offers it is not drawn at the Domain
 * level — so it is offered here instead.
 */
function EmptyProject() {
  const setNewDomainOpen = useUI((s) => s.setNewDomainOpen)
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-name text-muted-foreground">
      This Project has no Domain yet.
      <button
        type="button"
        onClick={() => setNewDomainOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-body font-medium text-primary-foreground transition-colors hover:bg-primary/90"
      >
        <Plus className="h-4 w-4" /> New domain
      </button>
    </div>
  )
}
