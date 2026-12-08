/**
 * Live's Access tab, as paths: who reaches what of the open Domain, and the way they reach it.
 * One graph, read left to right (Who → Through → Way in → Data and Calls), turned around whatever
 * is chosen: someone, a Class, a Method or a function, a Policy. Choosing anything on it turns it
 * around that; the way from what it was turned around before stays lit.
 *
 * It reads the instance through `AccessFacts` (`./adapter.ts`) and nothing else: the instance's
 * own answers, as whoever View as names; the engine on what its root reads; the installed Schema.
 * What none of them can tell yet says so, and why on hover.
 */

import type { LiveReader } from '@shared/contracts/live'

import { IdentityAvatar } from '@astrale-os/ui/identity-finder'
import { rootReader } from '@shared/contracts/live'
import { liveSource } from '@shared/contracts/source'
import { errorMessage } from '@shared/error-message'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronsUpDown, EyeOff, ShieldCheck, TriangleAlert } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { bundleQueryOptions } from '@/lib/domain-queries'
import { useLiveInstanceName } from '@/lib/hooks'
import { toggled } from '@/lib/set'
import { cn } from '@/lib/utils'

import type { Pins } from '../../canvas/pins'
import type { SceneBadge } from '../../scene/types'

import { TOOLBAR_CLEARANCE } from '../../canvas/palette'
import { SceneCanvas } from '../../canvas/scene-canvas'
import { PanelShell } from '../../panel-shell'
import { useProjectView, type Viewer } from '../../project/store'
import { useLiveInstance } from '../../project/use-project'
import { arrange } from '../../scene/arrange'
import { isViewRefused, liveSourcesOf } from '../sources'
import { ViewAs } from '../view-as'
import {
  type AccessFacts,
  instanceAccess,
  kindOf,
  ROOT,
  rootWho,
  type Who,
  type WhoAnswer,
} from './adapter'
import { AccessInspector, Chip } from './inspector'
import { accessModel, type AccessModel } from './model'
import { gateName, memberWho, pathsScene, type Pivot, pivotKey, pivotOf, whoId } from './scene'

const INSETS = { top: TOOLBAR_CLEARANCE, right: 0, bottom: 24, left: 0 }

export function LiveAccess({ domainId, origin }: { domainId: string; origin: string }) {
  const instance = useLiveInstanceName()
  const viewer = useProjectView((state) =>
    state.viewer?.instance === instance ? state.viewer : undefined,
  )
  if (!instance) return <Centered>Choose an instance for Live.</Centered>
  // another Domain, instance or viewer is read afresh, turned around whom View as names
  return (
    <AccessPaths
      key={`${instance}\u0000${domainId}\u0000${viewer?.id ?? ''}`}
      domainId={domainId}
      origin={origin}
      instance={instance}
      {...(viewer ? { viewer } : {})}
    />
  )
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="grid h-full place-items-center p-6 text-label text-muted-foreground">
      {children}
    </div>
  )
}

/** The scene id that stands for a pivot. */
function sceneIdOf(pivot: Pivot): string {
  return pivot.kind === 'who' ? whoId(pivot.id) : pivot.id
}

/** Someone, once each, the first kept. */
function once(whos: readonly (Who | undefined)[]): Who[] {
  const kept = new Map<string, Who>()
  for (const each of whos) if (each && !kept.has(each.id)) kept.set(each.id, each)
  return [...kept.values()]
}

/** What an answer for a pivot holds, with the pivot it answers. */
interface Answered extends WhoAnswer {
  readonly pivot: Pivot
}

function AccessPaths({
  domainId,
  origin,
  instance,
  viewer,
}: {
  domainId: string
  origin: string
  instance: string
  /** whom View as chose; none, the root */
  viewer?: Viewer
}) {
  const { info } = useLiveInstance()
  const root = info?.root?.status === 'proven' ? info.root.identity : undefined
  const schema = useQuery(bundleQueryOptions(domainId, liveSource(instance)))
  const model = useMemo(() => (schema.data ? accessModel(schema.data) : undefined), [schema.data])
  const facts = useMemo<AccessFacts | undefined>(
    () =>
      model &&
      instanceAccess({
        instance,
        model,
        ...(root ? { root } : {}),
        ...(viewer ? { keep: viewer.id } : {}),
      }),
    [instance, model, root, viewer],
  )
  // whoever it viewed the instance as to ask them is let go with it, and when the page goes
  useEffect(() => {
    if (facts === undefined) return
    const leave = () => facts.dispose()
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [facts])
  const listed = useQuery({
    queryKey: ['live', 'access', 'who', instance, origin, root ?? ''],
    enabled: facts !== undefined,
    staleTime: 60_000,
    queryFn: ({ signal }) => facts!.who(signal),
  })
  const me = useMemo<Who>(() => {
    if (viewer === undefined) return rootWho(root)
    const found = listed.data?.find((each) => each.id === viewer.id)
    // whom View as names, the instance can be viewed as
    return {
      ...(found ?? {
        id: viewer.id,
        name: viewer.name,
        kind: kindOf(viewer.class, origin),
        classKey: viewer.class,
      }),
      signsIn: true,
    }
  }, [viewer, listed.data, root, origin])
  const reader = useMemo<LiveReader>(
    () => (viewer ? { instance, as: viewer.id } : rootReader(instance)),
    [instance, viewer],
  )
  const refused = useRefusal(reader)

  const [trail, setTrail] = useState<readonly Pivot[]>(() => [{ kind: 'who', id: me.id }])
  const pivot = trail.at(-1)!
  const previous = trail.at(-2)
  const [met, setMet] = useState<ReadonlyMap<string, Who>>(() => new Map())
  const whoOf = useCallback(
    (id: string): Who | undefined =>
      id === me.id ? me : (met.get(id) ?? listed.data?.find((each) => each.id === id)),
    [me, met, listed.data],
  )
  const go = useCallback((next: Pivot, who?: Who) => {
    if (who) setMet((before) => new Map(before).set(who.id, who))
    setTrail((before) =>
      pivotKey(before.at(-1)!) === pivotKey(next) ? before : [...before, next].slice(-24),
    )
  }, [])
  const back = () => setTrail((before) => (before.length > 1 ? before.slice(0, -1) : before))

  // around a Class, a call or a Policy: the viewer, the few of each kind, and whom it was turned from
  const among = useMemo(
    () =>
      once([me, ...(listed.data ?? []), previous?.kind === 'who' ? whoOf(previous.id) : undefined]),
    [me, listed.data, previous, whoOf],
  )
  const pivotWho = pivot.kind === 'who' ? whoOf(pivot.id) : undefined
  const answer = useQuery({
    queryKey: [
      'live',
      'access',
      'paths',
      instance,
      domainId,
      root ?? '',
      pivotKey(pivot),
      pivot.kind === 'who' ? (pivotWho?.signsIn ?? '') : among.map((each) => each.id).join(','),
    ],
    enabled:
      facts !== undefined &&
      (pivot.kind === 'who' ? pivotWho !== undefined : listed.isSuccess || listed.isError),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<Answered> => {
      if (pivot.kind === 'who') return { pivot, reaches: [await facts!.reach(pivotWho!, signal)] }
      const gate = pivot.kind === 'gate' ? model!.gates.get(pivot.id) : undefined
      const answered = gate?.key
        ? await facts!.whoMatches(gate.key, among, signal)
        : await facts!.whoReaches(pivot.id, among, signal)
      return { pivot, ...answered }
    },
  })
  const current = answer.data && !answer.isPlaceholderData ? answer.data : undefined

  const drawn = useMemo(
    () =>
      model && answer.data
        ? pathsScene({
            model,
            pivot: answer.data.pivot,
            reaches: answer.data.reaches,
            ...(answer.data.partial ? { partial: answer.data.partial } : {}),
          })
        : undefined,
    [model, answer.data],
  )

  const [shut, setShut] = useState<readonly string[]>([])
  const [placed, setPlaced] = useState<Readonly<Record<string, Pins>>>({})
  const scene = drawn?.scene
  const arrangement = useMemo(
    () => (scene ? arrange(scene, { collapsed: new Set(shut) }) : undefined),
    [scene, shut],
  )
  const pins = (scene && placed[scene.key]) ?? EMPTY_PINS
  const [lit, setLit] = useState<string>()
  const [panel, setPanel] = useState(true)

  // a row pointed at lights its way; else the way from what the graph was turned around before,
  // but the root's, which passes everything; else every path drawn, the gates not matched unsaid
  const spotlight = useMemo(() => {
    if (!drawn) return undefined
    const carried =
      previous && pivotKey(previous) !== `who:${ROOT}` ? sceneIdOf(previous) : undefined
    const at = lit ?? carried
    if (at === undefined)
      return [
        ...drawn.scene.nodes.map((node) => node.id),
        ...drawn.scene.links.flatMap((link) => (link.latent ? [] : [link.id])),
      ]
    const own = drawn.ways.get(at)
    if (own) return own
    const through = [...drawn.ways.values()].filter((way) => way.includes(at)).flat()
    return through.length > 0
      ? [...new Set(through)]
      : drawn.scene.nodes.some((node) => node.id === at)
        ? [at]
        : undefined
  }, [drawn, lit, previous])

  const select = (id: string | undefined) => {
    if (id === undefined || !model || !answer.data) return
    const slot = id.lastIndexOf('.slot.')
    const next = pivotOf(slot > 0 ? id.slice(0, slot) : id, model)
    if (next === undefined) return
    setPanel(true)
    setLit(undefined)
    if (next.kind !== 'who') return go(next)
    const found =
      answer.data.reaches.find((each) => each.who.id === next.id)?.who ??
      answer.data.reaches
        .flatMap((each) => each.through)
        .map(memberWho)
        .find((each) => each.id === next.id)
    go(next, found)
  }

  const failed = schema.error ?? answer.error
  const state = failed
    ? 'error'
    : !model || answer.isPending
      ? 'loading'
      : answer.isFetching && answer.isPlaceholderData
        ? 'turning'
        : 'ready'

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="live-access"
      data-viewer={viewer?.id ?? 'root'}
      data-pivot={pivotKey(pivot)}
      data-state={state}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <span className="text-label text-muted-foreground">As</span>
        <IdentityButton instance={instance} origin={origin} viewer={viewer} />
        {refused !== undefined && viewer && <Refused name={viewer.name} why={refused} />}
        <span aria-hidden className="mx-1 h-4 w-px bg-border" />
        {trail.length > 1 && (
          <button
            type="button"
            data-testid="access-back"
            aria-label="Back"
            title="Back"
            onClick={back}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </button>
        )}
        {model && (
          <span className="min-w-0 truncate text-body font-medium" data-testid="access-crumb">
            {crumbOf(pivot, model, pivot.kind === 'who' ? whoOf(pivot.id) : undefined)}
          </span>
        )}
        <span className="ml-auto" />
        <Legend className="max-xl:hidden" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="relative min-h-0 flex-1">
          {scene && arrangement ? (
            <SceneCanvas
              key={`${domainId}:access`}
              scene={scene}
              arrangement={arrangement}
              domainId={domainId}
              selected={sceneIdOf(answer.data!.pivot)}
              {...(spotlight ? { spotlight, spotlightLinks: 'named' as const } : {})}
              insets={INSETS}
              pins={pins}
              onPlace={(next) => setPlaced((before) => ({ ...before, [scene.key]: next }))}
              {...(pins.size > 0
                ? {
                    onAutoArrange: () =>
                      setPlaced((before) => {
                        const { [scene.key]: _dropped, ...rest } = before
                        return rest
                      }),
                  }
                : {})}
              onSelect={select}
              onRevealed={() => {}}
              onToggleGroup={(group) => setShut((before) => [...toggled(before, group)].sort())}
              onIsolate={() => {}}
              lens="access"
              frameToken={scene.key}
            />
          ) : failed ? null : (
            <Centered>Reading the instance…</Centered>
          )}
          {failed && (
            <div className="absolute inset-0 grid place-items-center">
              <p
                data-testid="access-failed"
                title={errorMessage(failed)}
                className="flex items-center gap-1.5 text-label font-medium text-warning"
              >
                <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                Couldn’t read the instance
              </p>
            </div>
          )}
          {state === 'turning' && (
            <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
              <span className="rounded-full border bg-card px-2.5 py-0.5 text-label text-muted-foreground shadow-sm">
                Reading…
              </span>
            </div>
          )}
        </div>
        {panel && model && (
          <PanelShell onClose={() => setPanel(false)}>
            <AccessInspector
              domainId={domainId}
              model={model}
              pivot={pivot}
              answer={current}
              reader={reader}
              onPivot={(next, who) => {
                setLit(undefined)
                go(next, who)
              }}
              onLight={setLit}
            />
          </PanelShell>
        )}
      </div>
    </div>
  )
}

const EMPTY_PINS: Pins = new Map()

/** What the graph is turned around, in a few words. */
function crumbOf(pivot: Pivot, model: AccessModel, who: Who | undefined): string {
  if (pivot.kind === 'who') return who ? (who.kind === 'root' ? 'You · Root' : who.name) : ''
  if (pivot.kind === 'gate') {
    const gate = model.gates.get(pivot.id)
    return gate ? gateName(gate, model) : ''
  }
  const thing = model.things.find((each) => each.id === pivot.id)
  return thing ? (thing.owner ? `${thing.owner}.${thing.name}` : thing.name) : ''
}

const LEGEND: readonly SceneBadge[] = [
  { label: 'reaches', tone: 'success' },
  { label: 'if …', tone: 'warning', title: 'Only where a condition on what is reached holds' },
  { label: 'can’t', tone: 'delete' },
  {
    label: 'can’t tell yet',
    tone: 'warning',
    outline: true,
    title: 'The instance can’t answer this yet',
  },
]

function Legend({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-1.5', className)} data-testid="access-legend">
      {LEGEND.map((badge) => (
        <Chip key={badge.label} badge={badge} />
      ))}
    </div>
  )
}

/** Whom Access reads as, the root when no one is chosen, and the way to another: View as's picker. */
function IdentityButton({
  instance,
  origin,
  viewer,
}: {
  instance: string
  origin: string
  viewer: Viewer | undefined
}) {
  const [open, setOpen] = useState(false)
  const { info } = useLiveInstance()
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="access-identity"
          className={cn(
            'inline-flex h-8 min-w-0 items-center gap-2 rounded-md border bg-card px-2 text-body font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            open && 'bg-accent',
          )}
        >
          {viewer ? (
            <IdentityAvatar
              name={viewer.name}
              className={cn(
                'grid h-5 w-5 shrink-0 place-items-center overflow-hidden bg-identity/15 text-meta font-semibold text-identity',
                viewer.round ? 'rounded-full' : 'rounded',
              )}
            />
          ) : (
            <ShieldCheck className="h-4 w-4 text-success" aria-hidden />
          )}
          <span className="max-w-56 truncate">{viewer ? viewer.name : 'You'}</span>
          {!viewer && <span className="text-label font-normal text-muted-foreground">Root</span>}
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="w-80 p-1.5">
        <ViewAs
          instance={instance}
          origin={origin}
          {...(info?.root?.status === 'proven' ? { root: info.root.identity } : {})}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}

/**
 * Why the instance refuses to be viewed as `reader`, once one read as it says so: none for the root,
 * nor while it is not known.
 */
function useRefusal(reader: LiveReader): string | undefined {
  const { instance, as } = reader
  const probe = useQuery({
    queryKey: ['live', 'access', 'viewed', instance, as ?? ''],
    enabled: as !== undefined,
    staleTime: 60_000,
    retry: (failures, error) => !isViewRefused(error) && failures < 2,
    // the least read as it: whether it reads itself
    queryFn: async ({ signal }) => {
      await liveSourcesOf(reader).graph.seen({ ids: [as!], signal })
      return true
    },
  })
  return probe.isError && isViewRefused(probe.error) ? errorMessage(probe.error) : undefined
}

/** An identity the instance refuses to be viewed as: said once, why on hover. */
function Refused({ name, why }: { name: string; why: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          data-testid="access-refused"
          aria-description={why}
          className="inline-flex shrink-0 cursor-help items-center gap-1.5 rounded-md text-label font-semibold text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <EyeOff className="size-3.5 shrink-0" aria-hidden />
          Can’t view as {name}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-80">
        {why}
      </TooltipContent>
    </Tooltip>
  )
}
