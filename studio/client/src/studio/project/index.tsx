/**
 * The Project level, in its two modes. Build reads the folder: the
 * Project's Domains and what each Draft changes since its published version. Live reads one
 * instance: what is installed there, with its data.
 *
 * The map is the Studio's own Scene canvas, drawn from a pure projection of the versions answers
 * (`projectMap`, then `liveScene` in Live); the Index lists its Domains, and the panel reads
 * the selection. Every fact keeps its own state: a registry that cannot be reached marks what it
 * could not answer and blanks nothing else.
 */

import { KERNEL_ORIGIN, PROJECT_MAP_ID } from '@shared/contracts/project'
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'

import { toggled } from '@/lib/set'
import { useUI } from '@/lib/store'
import { reportMissing } from '@/lib/use-address'

import type { Frame } from '../canvas/frame'
import type { SceneBadge } from '../scene/types'
import type { InstalledDomain } from './live'

import { DOCK_CLEARANCE, TOOLBAR_CLEARANCE } from '../canvas/palette'
import { SceneCanvas } from '../canvas/scene-canvas'
import { useCanvas } from '../canvas/store'
import { useLensPins } from '../canvas/use-lens-pins'
import { InstallBanner } from '../dependencies/banner'
import { IndexRail } from '../index-rail/index-rail'
import { PanelOpener, PanelShell } from '../panel-shell'
import { arrange, defaultCollapsed } from '../scene/arrange'
import { isolateScene } from '../scene/focus'
import {
  DependencyLinePage,
  DraftPage,
  officialVersion,
  OutsidePage,
  ProjectPage,
} from './build-pages'
import { domainIconsOf, originUnread } from './facts'
import { liveScene, NOT_LISTED } from './live'
import { InstalledPage, InstancePage } from './live-pages'
import { domainNodeId, projectMap, targetOf } from './map'
import { DomainIcons } from './marks'
import { ReadingBar, ReadingWords } from './reading-progress'
import { useMapView } from './selection'
import { useProjectView } from './store'
import { useLiveInstance, useProjectFacts } from './use-project'

export interface ProjectLevelProps {
  /** Read one workspace Domain at the Schema level. */
  onOpenDomain: (domainId: string) => void
  /** Read one Publication read-only at the Schema level. */
  onOpenPublished: (origin: string, version: string) => void
}

/**
 * Where a Domain outside the Project stands on the instance; the Kernel is the instance itself.
 * One the instance does not name is not installed only where its listing is whole.
 */
function outsideState(
  origin: string,
  there: InstalledDomain | undefined,
  instance: string | undefined,
  partial: boolean,
): SceneBadge | undefined {
  if (origin === KERNEL_ORIGIN || !instance) return undefined
  if (there) return { label: `installed on ${instance}`, tone: 'success', dot: true }
  return partial
    ? { ...NOT_LISTED, label: `not listed on ${instance}` }
    : { label: `not installed on ${instance}`, tone: 'muted' }
}

/** The map's one reading, as its layout record keys it. */
const MAP_LENS = 'map'
const SCOPE = `${PROJECT_MAP_ID}:${MAP_LENS}`
const NOTHING: ReadonlySet<string> = new Set()

export function ProjectLevel({ onOpenDomain, onOpenPublished }: ProjectLevelProps) {
  const selected = useMapView((state) => state.selected)
  const reveal = useMapView((state) => state.reveal)
  const panelOpen = useMapView((state) => state.panelOpen)
  const select = useMapView((state) => state.select)
  const revealed = useMapView((state) => state.revealed)
  const setPanelOpen = useMapView((state) => state.setPanelOpen)

  const { projectDomains, ...facts } = useProjectFacts()
  const live = useLiveInstance()
  const setMode = useProjectView((state) => state.setMode)
  // Live is read on an instance: without one, there is only Build
  const inLive = useProjectView((state) => state.mode === 'live') && live.name !== undefined
  const ready = live.installed.status === 'ready' ? live.installed : undefined
  const installed = ready?.domains
  const built = useMemo(() => projectMap(facts.domains), [facts.domains])
  const scene = useMemo(
    () =>
      inLive
        ? liveScene(built, installed, {
            partial: ready?.partial === true,
            ...(ready?.map ? { map: ready.map } : {}),
            unread: new Set(
              facts.domains.filter(originUnread).map((domain) => domainNodeId(domain.summary.id)),
            ),
          })
        : built,
    [built, inLive, installed, ready?.partial, ready?.map, facts.domains],
  )
  // in Live, a Domain wears what it runs there: its installed Schema's icon, else its release's logo
  const icons = useMemo(() => {
    const built = domainIconsOf(facts.domains)
    if (!inLive || !ready?.map) return built
    const there = new Map(built)
    for (const one of ready.map) if (one.icon !== undefined) there.set(one.origin, one.icon)
    return there
  }, [facts.domains, inLive, ready?.map])

  // A selection the map no longer draws — a Domain removed, a dependency dropped — is let go.
  const drawn = useMemo(
    () => new Set([...scene.nodes.map((node) => node.id), ...scene.links.map((link) => link.id)]),
    [scene],
  )
  const shownSelection = selected && drawn.has(selected) ? selected : undefined

  // A selection an address named is checked once the map draws everything it can, every Domain's
  // sources read and, in Live, what the instance runs: one it does not draw lands on its Domain,
  // else on nothing, and is said once. While the Project's own reads fail, nothing can tell, and
  // the selection stays as named.
  const arrived = useMapView((state) => state.arrived)
  const mapRead =
    facts.domains.every((domain) => domain.local.status !== 'loading') &&
    !(inLive && live.installed.status === 'reading')
  useEffect(() => {
    if (!arrived) return
    if (facts.project.status === 'error') return useMapView.getState().settleArrival()
    if (!mapRead) return
    if (!drawn.has(arrived)) {
      const named = targetOf(arrived)
      const owner = named && named.kind !== 'origin' ? `domain:${named.domainId}` : undefined
      const nearest = owner && drawn.has(owner) ? owner : undefined
      const originOf = (domainId: string) =>
        projectDomains.find((domain) => domain.id === domainId)?.origin ?? domainId
      const what = !named
        ? arrived
        : named.kind === 'domain'
          ? `Domain ${named.domainId}`
          : named.kind === 'origin'
            ? `Domain ${named.origin}`
            : `dependency “${named.alias}” of ${originOf(named.domainId)}`
      useMapView.getState().select(nearest)
      reportMissing(
        `The Project map draws no ${what}: ${nearest ? `${originOf(nearest.slice('domain:'.length))} is selected instead` : 'nothing is selected'}.`,
        { level: 'project' },
      )
    }
    useMapView.getState().settleArrival()
  }, [arrived, drawn, facts.project.status, mapRead, projectDomains])

  // Where the reader placed cards and which groups they shut, kept like a Schema map's: in a
  // layout record, the scanned workspace's, so a reload and another browser find it again.
  const {
    ready: arrangementRead,
    pins,
    place,
    reset,
    collapsed: storedCollapsed,
    collapse,
  } = useLensPins(PROJECT_MAP_ID, MAP_LENS)
  const isolatedId = useCanvas((state) => state.isolated[SCOPE])
  const setIsolated = useCanvas((state) => state.setIsolated)
  const collapsed = useMemo(
    () => (storedCollapsed ? new Set(storedCollapsed) : defaultCollapsed(scene)),
    [scene, storedCollapsed],
  )
  const isolated = useMemo(
    () => (isolatedId ? isolateScene(scene, isolatedId) : null),
    [isolatedId, scene],
  )
  const shown = isolated ?? scene
  const arrangement = useMemo(
    () => arrange(shown, { collapsed: isolated ? NOTHING : collapsed }),
    [collapsed, isolated, shown],
  )

  const shownFrame = useRef<Frame | null>(null)
  const onFrame = useCallback((frame: Frame) => {
    shownFrame.current = frame
  }, [])
  const onPlace = useCallback(
    (next: typeof pins) => (isolated ? undefined : place(next)),
    [isolated, place],
  )
  const onAutoArrange = useCallback(() => {
    const before = reset()
    toast('The Project map is arranged automatically again', {
      action: { label: 'Undo', onClick: () => place(before) },
    })
  }, [place, reset])
  const onToggleGroup = useCallback(
    (group: string) => {
      const frame = shownFrame.current
      if (!isolated && frame && frame.arrangement === arrangement) place(frame.pins)
      collapse([...toggled(collapsed, group)], collapsed)
    },
    [arrangement, collapse, collapsed, isolated, place],
  )
  const onIsolate = useCallback((id: string | null) => setIsolated(SCOPE, id), [setIsolated])
  const onSelect = useCallback((id: string | undefined) => select(id), [select])
  const selectAndReveal = useCallback((id: string) => select(id, true), [select])

  const panelSide = useUI((state) => state.panelSide)
  const setNewDomainOpen = useUI((state) => state.setNewDomainOpen)
  const insets = useMemo(
    () => ({
      top: TOOLBAR_CLEARANCE,
      right: 0,
      bottom: panelSide === 'bottom' ? DOCK_CLEARANCE : 0,
      left: 0,
    }),
    [panelSide],
  )

  // Esc backs out of the selection; an open dialog or the canvas claims it first.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (useProjectView.getState().publishing) return
      select(undefined)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [select])

  const shownTarget = targetOf(shownSelection)
  const domainOf = (domainId: string) =>
    facts.domains.find((domain) => domain.summary.id === domainId)

  const shownDomain =
    shownTarget && shownTarget.kind !== 'origin' ? domainOf(shownTarget.domainId) : undefined

  let page: ReactNode
  if (shownTarget?.kind === 'domain' && shownDomain) {
    page = inLive ? (
      <InstalledPage
        domain={shownDomain}
        live={live}
        onOpenDomain={onOpenDomain}
        onBuild={() => setMode('build')}
      />
    ) : (
      <DraftPage
        domain={shownDomain}
        onOpenDomain={onOpenDomain}
        onRetry={() => facts.refresh(shownDomain.summary.id)}
      />
    )
  } else if (shownTarget?.kind === 'dependency' && shownDomain) {
    page = (
      <DependencyLinePage
        domain={shownDomain}
        alias={shownTarget.alias}
        domains={facts.domains}
        judged={!inLive}
        onSelect={selectAndReveal}
      />
    )
  } else if (shownTarget?.kind === 'origin') {
    const { origin } = shownTarget
    // in Live, the Publication of what the instance runs, when one names it
    const there = installed?.find((one) => one.origin === origin)
    page = (
      <OutsidePage
        origin={origin}
        state={
          inLive && installed
            ? outsideState(origin, there, live.name, ready?.partial === true)
            : undefined
        }
        version={inLive ? there?.version : officialVersion(facts.domains, origin)}
        domains={facts.domains}
        onSelect={selectAndReveal}
        onOpenPublished={onOpenPublished}
      />
    )
  } else if (inLive) {
    page = <InstancePage live={live} domains={facts.domains} onSelect={selectAndReveal} />
  } else {
    page = (
      <ProjectPage
        domains={facts.domains}
        project={facts.project}
        onSelect={selectAndReveal}
        onOpenPublished={onOpenPublished}
        onRereadProject={facts.rereadProject}
        onReadAgain={(domainIds) => Promise.all(domainIds.map((id) => facts.refresh(id)))}
        onNewDomain={() => setNewDomainOpen(true)}
      />
    )
  }

  // only until the Studio first answers: it answers at once, with what it holds. The map waits
  // for its record too, as a Schema's does: a card dropped before the record is read would be
  // put back by the read's answer.
  const reading =
    (facts.project.status === 'loading' || !arrangementRead) && projectDomains.length > 0

  return (
    <DomainIcons value={icons}>
      <div
        className="flex h-full flex-col"
        data-testid="project-level"
        data-mode={inLive ? 'live' : 'build'}
      >
        {!inLive && <InstallBanner />}
        <div className="flex min-h-0 flex-1">
          <IndexRail
            scene={shown}
            domainId={PROJECT_MAP_ID}
            selected={shownSelection}
            collapsed={isolated ? NOTHING : collapsed}
            onToggleGroup={onToggleGroup}
            onSelect={selectAndReveal}
            onClearSelection={() => select(undefined)}
          />
          <div className="relative min-w-0 flex-1">
            {reading ? (
              <div
                role="status"
                data-testid="scene-canvas-status"
                className="flex h-full flex-col items-center justify-center gap-1.5 bg-canvas text-muted-foreground"
              >
                <span>Reading the Project…</span>
              </div>
            ) : projectDomains.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-1 bg-canvas px-6 text-center">
                <p className="text-name font-medium">This Project holds no Domain.</p>
                <p className="text-body text-muted-foreground">
                  The registry is still listed in the panel.
                </p>
              </div>
            ) : (
              <SceneCanvas
                key={PROJECT_MAP_ID}
                scene={shown}
                arrangement={arrangement}
                domainId={PROJECT_MAP_ID}
                selected={shownSelection}
                revealTarget={reveal}
                isolated={isolated ? isolatedId : undefined}
                notice={<ReadingWords />}
                insets={insets}
                pins={isolated ? new Map() : pins}
                onPlace={onPlace}
                onAutoArrange={pins.size > 0 && !isolated ? onAutoArrange : undefined}
                onFrame={onFrame}
                onSelect={onSelect}
                onOpen={(id) => {
                  // a Domain of the Project opens on a double click; anything else stays selected
                  const target = targetOf(id)
                  if (target?.kind === 'domain') onOpenDomain(target.domainId)
                }}
                onRevealed={revealed}
                onToggleGroup={onToggleGroup}
                onIsolate={onIsolate}
              />
            )}
            <ReadingBar />
            {!panelOpen && (
              <PanelOpener
                label={inLive ? 'Instance panel' : 'Project panel'}
                onOpen={() => setPanelOpen(true)}
              />
            )}
          </div>
          {panelOpen && (
            <PanelShell onClose={() => (shownSelection ? select(undefined) : setPanelOpen(false))}>
              {page}
            </PanelShell>
          )}
        </div>
      </div>
    </DomainIcons>
  )
}
