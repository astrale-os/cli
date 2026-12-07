/**
 * Live's Query tab, drawn: the Domain's own Queries run on the instance, as Live's reader (its root,
 * or whom View as chose), each answer a graph on the canvas. At rest the map is the Schema measured on the instance: every Class with
 * how many Nodes the instance holds of it, every relationship with how many Edges.
 *
 * A Query runs as the Domain wrote it (`server/instances/live-query.ts`): its filters, order and
 * bounds apply. What it needs is asked in place, over the map; a Node it takes is offered from the
 * instance, the first one picked for a start.
 */

import type { LiveGraph, LiveQueryResult, LiveReader } from '@shared/contracts/live'
import type {
  DefinitionInputField,
  DefinitionLink,
  StudioDataset,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

import { readerKey } from '@shared/contracts/live'
import { BUILD_SOURCE } from '@shared/contracts/source'
import { type IrClassRef, parseClassRefKey } from '@shared/schema/identity'
import { useQuery } from '@tanstack/react-query'
import {
  ChevronDown,
  CircleSlash,
  CloudOff,
  LoaderCircle,
  Locate,
  Ruler,
  Search,
  ShieldX,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'

import { buttonVariants } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { bundleQueryOptions } from '@/lib/domain-queries'
import { useBundle } from '@/lib/hooks'
import { toggled } from '@/lib/set'
import { cn } from '@/lib/utils'

import type { Pins } from '../canvas/pins'
import type { Scene, SceneEntry, SceneGroup } from '../scene/types'

import { countFigure } from '../canvas/metrics'
import { TOOLBAR_CLEARANCE } from '../canvas/palette'
import { SceneCanvas } from '../canvas/scene-canvas'
import { isA } from '../data/lineage'
import { datasetModel, nodeId } from '../data/model'
import { DataPanel } from '../data/panel'
import { projectData, regionsAtRest } from '../data/project'
import { IndexRail } from '../index-rail/index-rail'
import { Page } from '../inspector/parts'
import { classTarget, projectStructure } from '../lenses/structure'
import { PanelShell } from '../panel-shell'
import { arrange } from '../scene/arrange'
import { constantReferences } from '../schema/constants'
import { StateChip } from '../state-chip'
import { instanceState, NO_ACCESS, unknownQueries } from '../states'
import { countedScene } from './counted-scene'
import { downloadLiveFile } from './file-download'
import { type LiveQueries, liveQueriesOf, rootsOf, titleOf } from './queries'
import { QueryModeSlot } from './query-mode'
import { isNoAccess, liveSourcesOf } from './sources'

const NOTHING: ReadonlySet<string> = new Set()
const NO_PINS: Pins = new Map()
const MEASURE = 'live.measure'
const QUERY = 'query.'
const INSETS = { top: TOOLBAR_CLEARANCE, right: 0, bottom: 24, left: 0 }
/** The most a count reads before it says "more than". */
const UP_TO = 100_000
/** The Nodes a parameter offers from the instance. */
const OFFERED = 100

// ── What the reader asks, kept per Domain and Live reader for the session ─────────────────────────

/** A Node the Finder showed on the graph, drawn with its neighbours. */
export interface AroundNode {
  id: string
  /** its Class's Key */
  class: string
  label: string
}

interface GraphView {
  query?: string
  /** with no Query open: a Node shown from the Finder, with its neighbours */
  around?: AroundNode
  /** each parameter's value, by field name: Node ids, or the value typed */
  values: Readonly<Record<string, readonly string[]>>
  /** the parameters the Studio filled, to start */
  picked: Readonly<Record<string, true>>
  selected?: string
}

const EMPTY_VIEW: GraphView = { values: {}, picked: {} }

interface GraphState {
  views: Readonly<Record<string, GraphView>>
  update(scope: string, change: (view: GraphView) => GraphView): void
}

export const useLiveGraph = create<GraphState>((set) => ({
  views: {},
  update: (scope, change) =>
    set((state) => ({
      views: { ...state.views, [scope]: change(state.views[scope] ?? EMPTY_VIEW) },
    })),
}))

const scopeOf = (domainId: string, reader: LiveReader) => `${domainId}\n${readerKey(reader)}`

/** Open a Query, or the measure with none; the selection does not carry over. */
export function openLiveQuery(domainId: string, reader: LiveReader, query: string | undefined) {
  useLiveGraph
    .getState()
    .update(scopeOf(domainId, reader), (view) =>
      view.query === query && view.around === undefined
        ? view
        : { values: {}, picked: {}, ...(query === undefined ? {} : { query }) },
    )
}

/** Show a Node on the graph, with its neighbours, selected. */
export function showOnGraph(domainId: string, reader: LiveReader, node: AroundNode) {
  useLiveGraph.getState().update(scopeOf(domainId, reader), () => ({
    values: {},
    picked: {},
    around: node,
    selected: nodeId(node.id),
  }))
}

/**
 * The relationships a Node of `classKey` can stand at, as the Schema declares them: each followed
 * one step from it, out of its source end, into its target end.
 */
function stepsAround(
  bundle: StudioSchemaBundle,
  classKey: string,
): { via: string; direction: 'outgoing' | 'incoming' }[] {
  const ref = parseClassRefKey(classKey)
  if (!ref) return []
  const steps: { via: string; direction: 'outgoing' | 'incoming' }[] = []
  for (const member of Object.values(bundle.ir?.classes ?? {})) {
    if (member.type !== 'edge') continue
    member.endpoints?.slice(0, 2).forEach((end, index) => {
      const declared = (end.refs ?? []).filter((one): one is IrClassRef => one.kind === 'class')
      const accepted =
        declared.length > 0
          ? declared
          : end.types.map((name) => ({ origin: member.origin, kind: 'class' as const, name }))
      if (accepted.some((one) => isA(bundle, ref, one)))
        steps.push({
          via: `${member.origin}:class.${member.name}`,
          direction: index === 0 ? 'outgoing' : 'incoming',
        })
    })
  }
  return steps
}

// ── A Query's input, from the parameters asked ────────────────────────────────────────────────

/** The Class a Node parameter names, by Key: the one `build` reads it as. */
function classOfField(field: DefinitionInputField, origin: string): string | undefined {
  const named = field.uses.find((use) => use.kind === 'node')?.class
  if (!named) return undefined
  return named.includes(':class.') ? named : `${origin}:class.${named}`
}

const takesNodes = (field: DefinitionInputField) => field.kind === 'node' || field.kind === 'nodes'

function valueOf(field: DefinitionInputField, held: readonly string[]): unknown {
  if (field.kind === 'nodes' || field.kind === 'values') return held
  const [one] = held
  if (one === undefined) return undefined
  if (field.literals) return field.literals.find((literal) => String(literal) === one) ?? one
  if (
    field.type !== undefined &&
    /\bnumber\b/u.test(field.type) &&
    one.trim() !== '' &&
    !Number.isNaN(Number(one))
  )
    return Number(one)
  if (field.kind === 'unknown') {
    try {
      return JSON.parse(one)
    } catch {
      return one
    }
  }
  return one
}

/** The input the Query is run with, or why it cannot run yet. */
function inputOf(
  definition: DefinitionLink,
  values: GraphView['values'],
): { ready: true; input: unknown } | { ready: false } {
  const input = definition.input
  if (!input || input.form === 'none') return { ready: true, input: undefined }
  const fields = input.fields
  const missing = fields.some((field) => !field.optional && !(values[field.name]?.length ?? 0))
  if (missing) return { ready: false }
  if (input.form === 'value')
    return { ready: true, input: valueOf(fields[0]!, values[fields[0]!.name] ?? []) }
  if (input.form === 'unread') {
    const typed = values.input?.[0]
    if (typed === undefined) return { ready: true, input: undefined }
    try {
      return { ready: true, input: JSON.parse(typed) }
    } catch {
      return { ready: true, input: typed }
    }
  }
  const object: Record<string, unknown> = {}
  for (const field of fields) {
    const held = values[field.name]
    if (held?.length) object[field.name] = valueOf(field, held)
  }
  return { ready: true, input: object }
}

/** The parameters to ask: the input's fields, or one free value when the reading cannot tell. */
function fieldsOf(definition: DefinitionLink): readonly DefinitionInputField[] {
  const input = definition.input
  if (!input || input.form === 'none') return []
  if (input.form === 'unread')
    return [
      {
        name: 'input',
        optional: true,
        type: 'unknown',
        kind: 'unknown',
        file: definition.file,
        line: definition.line,
        uses: [],
      },
    ]
  return input.fields
}

async function runQuery(
  domainId: string,
  { instance, as }: LiveReader,
  query: string,
  input: unknown,
  signal: AbortSignal,
): Promise<LiveQueryResult> {
  const response = await fetch(`/api/domain/${encodeURIComponent(domainId)}/live/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instance, as, query, ...(input === undefined ? {} : { input }) }),
    signal,
  })
  if (!response.ok) {
    const said = (await response.json().catch(() => undefined)) as { error?: string } | undefined
    return { ok: false, kind: 'error', error: said?.error ?? response.statusText }
  }
  return (await response.json()) as LiveQueryResult
}

/**
 * What a Query read, as a dataset the Data level draws: the Domain's constants among its Nodes,
 * known by their Class and values (`constantReferences`).
 */
function datasetOf(
  graph: LiveGraph,
  bundle: StudioSchemaBundle,
  origin: string,
  key: string,
): StudioDataset {
  return {
    status: 'ready',
    path: key,
    id: key,
    origin,
    revision: '',
    schemaMatch: true,
    references: constantReferences(bundle, graph.nodes),
    nodes: graph.nodes,
    edges: graph.edges,
    variables: {},
  }
}

// ── The Schema measured on the instance ─────────────────────────────────────────────────────

const CLASS_KINDS = new Set(['class', 'imported class', 'kernel class'])

/** A Class's or relationship's Key, from the selection id the Structure gives it. */
function keyOfTarget(target: string, origin: string): string | undefined {
  if (!target.startsWith('class.')) return undefined
  const rest = target.slice('class.'.length)
  return rest.includes(':class.') ? rest : `${origin}:class.${rest}`
}

interface InstanceMeasure {
  /** every Class the Structure draws, with its Nodes, those of descending Classes included */
  classes: { target: string; origin: string; name: string; nodes: number; more: boolean }[]
  relations: Map<string, { target: string; name: string; edges: number }>
  /** the Classes and relationships the instance does not declare: what it runs predates them */
  missing: Set<string>
  /** the Classes and relationships the reader may not read: never counted as holding nothing */
  denied: Set<string>
  /** the Domain's own, as the instance declares them: Nodes of its Classes, Edges of its relationships */
  nodes: number
  edges: number
  more: boolean
}

/** A count the instance refuses because it does not declare the Class. */
const undeclared = (error: unknown) =>
  error instanceof Error && /QUERY_CLASS|Class the schema declares/u.test(error.message)

/**
 * The Schema measured on the instance, as `reader` sees it: a Class or relationship it may not read
 * goes uncounted, and a reader who may read none is refused (`NoAccess`), never shown an empty
 * instance.
 */
function useInstanceMeasure(reader: LiveReader, bundle: StudioSchemaBundle | undefined) {
  const origin = bundle?.ir?.domain ?? ''
  return useQuery({
    queryKey: ['live', 'measure', readerKey(reader), origin, bundle?.renderFingerprint ?? ''],
    enabled: !!bundle?.ir,
    staleTime: 30_000,
    retry: (failures, error) => !isNoAccess(error) && failures < 3,
    queryFn: async ({ signal }): Promise<InstanceMeasure> => {
      const structure = projectStructure(bundle!, {})
      const { count } = liveSourcesOf(reader).graph
      const missing = new Set<string>()
      const denied = new Set<string>()
      let refusal: unknown
      // one count per Class and relationship, asked at once: they travel to the instance together
      const each = async (target: string, what: 'nodes' | 'edges') => {
        const key = keyOfTarget(target, origin)
        if (!key) return undefined
        try {
          return { key, found: await count({ [what]: [key], upTo: UP_TO, signal }) }
        } catch (error) {
          if (undeclared(error)) missing.add(target)
          else if (isNoAccess(error)) {
            denied.add(target)
            refusal ??= error
          } else if (signal.aborted) throw error
          return undefined
        }
      }
      const [classes, relations] = await Promise.all([
        Promise.all(
          structure.nodes
            .filter((node) => CLASS_KINDS.has(node.kind))
            .map(async (node) => ({ node, counted: await each(node.id, 'nodes') })),
        ),
        Promise.all(
          structure.links
            .filter((link) => link.kind === 'relationship')
            .map(async (link) => ({ link, counted: await each(link.id, 'edges') })),
        ),
      ])
      // a reader who may count nothing is refused, not shown an empty instance
      if (refusal && [...classes, ...relations].every(({ counted }) => !counted)) throw refusal
      // the Domain's own in all, counted once each, of what the instance declares
      const own = (counted: { key: string } | undefined) =>
        counted && counted.key.startsWith(`${origin}:class.`) ? [counted.key] : []
      const ownClasses = classes.flatMap(({ counted }) => own(counted))
      const ownRelations = relations.flatMap(({ counted }) => own(counted))
      const [nodes, edges] = await Promise.all([
        ownClasses.length > 0
          ? count({ nodes: ownClasses, upTo: UP_TO, signal })
          : { value: 0, more: false },
        ownRelations.length > 0
          ? count({ edges: ownRelations, upTo: UP_TO, signal })
          : { value: 0, more: false },
      ])
      return {
        classes: classes.flatMap(({ node, counted }) => {
          if (!counted) return []
          const at = counted.key.indexOf(':class.')
          return [
            {
              target: node.id,
              origin: counted.key.slice(0, at),
              name: counted.key.slice(at + ':class.'.length),
              nodes: counted.found.value,
              more: counted.found.more,
            },
          ]
        }),
        relations: new Map(
          relations.flatMap(({ link, counted }) =>
            counted
              ? [
                  [
                    link.id,
                    { target: link.id, name: link.name ?? link.label, edges: counted.found.value },
                  ] as const,
                ]
              : [],
          ),
        ),
        missing,
        denied,
        nodes: nodes.value,
        edges: edges.value,
        more: nodes.more || edges.more,
      }
    },
  })
}

// ── The level ───────────────────────────────────────────────────────────────────────────────

export function LiveGraphMode({
  domainId,
  origin,
  reader,
}: {
  domainId: string
  origin: string
  reader: LiveReader
}) {
  const { data: bundle, error } = useBundle(domainId)
  // the Project's own, to run its Queries while the instance runs the Schema they were written to
  const { data: draft } = useQuery(bundleQueryOptions(domainId, BUILD_SOURCE))
  const listed = useMemo(() => (bundle ? liveQueriesOf(bundle, draft) : undefined), [bundle, draft])
  if (error)
    return (
      <Centered icon={<TriangleAlert className="h-5 w-5 text-warning" aria-hidden />}>
        The Domain’s Schema could not be read.
      </Centered>
    )
  if (!bundle || !listed) return <LevelSkeleton />
  if (!bundle.ir && bundle.error?.kind === 'instance')
    return (
      <Centered icon={null}>
        <StateChip
          state={instanceState(bundle.error.reason, reader.instance, bundle.error.message)}
        />
      </Centered>
    )
  return (
    <LiveGraphLevel
      domainId={domainId}
      origin={origin}
      reader={reader}
      bundle={bundle}
      listed={listed}
    />
  )
}

function LiveGraphLevel({
  domainId,
  origin,
  reader,
  bundle,
  listed,
}: {
  domainId: string
  origin: string
  reader: LiveReader
  bundle: StudioSchemaBundle
  listed: LiveQueries
}) {
  const { instance } = reader
  const readBy = readerKey(reader)
  const scope = scopeOf(domainId, reader)
  const view = useLiveGraph((state) => state.views[scope] ?? EMPTY_VIEW)
  const update = useLiveGraph((state) => state.update)
  const domain = bundle.ir?.domain ?? origin
  const { queries } = listed
  const definition = queries.find((one) => one.id === view.query)
  const fields = useMemo(() => (definition ? fieldsOf(definition) : []), [definition])
  const asked = definition ? inputOf(definition, view.values) : undefined
  const input = asked?.ready ? asked.input : undefined
  const inputKey = JSON.stringify(input ?? null)

  const select = useCallback(
    (id: string | undefined) => update(scope, (before) => ({ ...before, selected: id })),
    [scope, update],
  )
  const open = useCallback(
    (query: string | undefined) => openLiveQuery(domainId, reader, query),
    [domainId, reader],
  )

  // The Query run on the instance; the answer before stays, dimmed, while the same Query runs again.
  const run = useQuery<LiveQueryResult>({
    queryKey: ['live', 'query', domainId, readBy, definition?.id ?? '', inputKey],
    enabled: !!definition && asked?.ready === true,
    staleTime: 30_000,
    retry: false,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[4] === definition?.id ? previous : undefined,
    queryFn: ({ signal }) => runQuery(domainId, reader, definition!.id, input, signal),
  })
  const result = definition ? run.data : undefined

  // A Node from the Finder, with its neighbours, while no Query is open.
  const around = definition ? undefined : view.around
  const aroundRun = useQuery({
    queryKey: ['live', 'around', readBy, around?.id ?? '', bundle.renderFingerprint ?? ''],
    enabled: !!around,
    staleTime: 30_000,
    retry: false,
    queryFn: ({ signal }) =>
      liveSourcesOf(reader).graph.around({
        id: around!.id,
        origin: domain,
        steps: stepsAround(bundle, around!.class),
        signal,
      }),
  })
  const graph = definition
    ? result?.ok
      ? result.graph
      : undefined
    : around
      ? aroundRun.data
      : undefined

  const measured = useInstanceMeasure(reader, bundle)

  // What the map draws: the answer's graph, else the Schema measured on the instance.
  const sceneKey = definition
    ? `${QUERY}${definition.id}`
    : around
      ? `around.${around.id}`
      : MEASURE
  const model = useMemo(
    () =>
      graph
        ? datasetModel(
            datasetOf(graph, bundle, domain, `live:${readBy}:${sceneKey}:${inputKey}`),
            bundle,
          )
        : undefined,
    [bundle, domain, graph, inputKey, readBy, sceneKey],
  )
  const [shut, setShut] = useState<Record<string, readonly string[]>>({})
  const collapsed = useMemo(
    () => (shut[sceneKey] ? new Set(shut[sceneKey]) : model ? regionsAtRest(model) : NOTHING),
    [model, sceneKey, shut],
  )
  const projection = useMemo(
    () =>
      model
        ? projectData(model, {
            tab: 'query',
            collapsed,
            identities: NOTHING,
            pathless: true,
            // the Node shown from the Finder is its own card, whatever its region
            ...(around ? { focus: [around.id] } : {}),
          })
        : undefined,
    [around, collapsed, model],
  )
  const measure = measured.data
  const restScene = useMemo<Scene>(
    () =>
      measure
        ? countedScene(
            bundle,
            { origin: domain, classes: measure.classes },
            measure.relations,
            `live:${readBy}`,
            'The instance',
            measure,
          )
        : projectStructure(bundle, {}),
    [bundle, domain, readBy, measure],
  )
  const scene = projection ? projection.scene : definition || around ? EMPTY_SCENE : restScene
  const arrangement = useMemo(() => arrange(scene, { collapsed }), [collapsed, scene])
  const [placed, setPlaced] = useState<Record<string, Pins>>({})
  const pins = placed[sceneKey] ?? NO_PINS

  const selected =
    view.selected !== undefined &&
    (scene.nodes.some((node) => node.id === view.selected) ||
      scene.links.some((link) => link.id === view.selected) ||
      scene.groups.some((group) => group.id === view.selected))
      ? view.selected
      : undefined

  // The Index: the Schema measured, then every Query of the Domain under the Class it starts from.
  const index = useMemo<Scene>(() => {
    const groups: SceneGroup[] = [{ id: 'live.instance', label: 'This instance' }]
    const entries: SceneEntry[] = [
      {
        id: MEASURE,
        label: 'Every Class, counted',
        group: 'live.instance',
        tone: 'muted',
        icon: { glyph: 'measure' },
      },
    ]
    for (const each of queries) {
      const root = rootsOf(bundle, each)[0]?.name ?? 'Other'
      const group = `live.queries.${root}`
      if (!groups.some((known) => known.id === group))
        groups.push({ id: group, label: `From ${root}` })
      entries.push({
        id: `${QUERY}${each.id}`,
        label: titleOf(each),
        group,
        tone: 'fn',
        icon: { glyph: 'query' },
      })
    }
    if ('hint' in listed) {
      groups.push({ id: 'live.queries', label: 'Queries' })
      entries.push({
        id: 'live.queries.none',
        label: unknownQueries(listed.hint).label,
        title: listed.hint,
        group: 'live.queries',
        tone: 'muted',
        icon: { glyph: 'query' },
        quiet: true,
      })
    }
    return {
      key: `live:${readBy}:${queries.length}`,
      nodes: [],
      links: [],
      groups: [],
      folded: [],
      index: { groups, entries, empty: 'The Domain declares no Query.' },
    }
  }, [bundle, readBy, listed, queries])
  const [indexShut, setIndexShut] = useState<ReadonlySet<string>>(NOTHING)

  // Esc backs out of the selection, then out of the Query.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const current = useLiveGraph.getState().views[scope]
      if (current?.selected) select(undefined)
      else if (current?.query || current?.around) open(undefined)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, scope, select])

  // At rest, a Class selected says what it holds and the Queries that start from it.
  const restClass =
    !definition && selected ? measure?.classes.find((cls) => cls.target === selected) : undefined
  const starting = useMemo(
    () =>
      restClass
        ? queries.filter((each) =>
            rootsOf(bundle, each).some((root) => classTarget(root, domain) === restClass.target),
          )
        : [],
    [bundle, domain, queries, restClass],
  )

  const state: string = around
    ? aroundRun.isPending
      ? 'running'
      : aroundRun.isError
        ? isNoAccess(aroundRun.error)
          ? 'denied'
          : 'error'
        : 'ready'
    : !definition
      ? measured.isPending
        ? 'measuring'
        : measured.isError
          ? isNoAccess(measured.error)
            ? 'denied'
            : 'error'
          : 'measured'
      : !asked?.ready
        ? 'asking'
        : run.isPending || (run.isFetching && run.isPlaceholderData)
          ? 'running'
          : result && !result.ok
            ? result.kind
            : graph && graph.nodes.length === 0
              ? 'empty'
              : run.isError
                ? 'error'
                : 'ready'

  return (
    <div
      className="flex h-full min-h-0"
      data-testid="live-graph"
      data-state={state}
      data-ask={definition?.id ?? (around ? 'around' : 'measure')}
    >
      <IndexRail
        scene={index}
        domainId={domainId}
        selected={sceneKey}
        collapsed={indexShut}
        onToggleGroup={(group) => setIndexShut((before) => toggled(before, group))}
        onSelect={(id) => open(id.startsWith(QUERY) ? id.slice(QUERY.length) : undefined)}
        onClearSelection={() => open(undefined)}
        dataLevel
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <GraphBar
          reader={reader}
          origin={domain}
          {...(definition ? { definition } : {})}
          {...(around ? { around } : {})}
          fields={fields}
          view={view}
          measure={measure}
          measuring={measured.isPending}
          running={definition ? run.isFetching : aroundRun.isFetching}
          graph={graph}
          refusedInput={result?.ok === false && result.kind === 'input'}
          onValue={(field, values, picked) =>
            update(scope, (before) => {
              const { [field]: _value, ...values0 } = before.values
              const { [field]: _picked, ...picked0 } = before.picked
              return {
                ...before,
                values: values ? { ...values0, [field]: values } : values0,
                picked: picked ? { ...picked0, [field]: true } : picked0,
                selected: undefined,
              }
            })
          }
          onClose={() => open(undefined)}
        />
        <div className="relative min-h-0 flex-1">
          <SceneCanvas
            key={`${domainId}:${readBy}:live`}
            scene={scene}
            arrangement={arrangement}
            domainId={domainId}
            {...(selected ? { selected } : {})}
            insets={INSETS}
            pins={pins}
            onPlace={(next) => setPlaced((before) => ({ ...before, [sceneKey]: next }))}
            {...(pins.size > 0
              ? {
                  onAutoArrange: () =>
                    setPlaced((before) => {
                      const { [sceneKey]: _dropped, ...rest } = before
                      return rest
                    }),
                }
              : {})}
            onSelect={select}
            onRevealed={() => {}}
            onToggleGroup={(group) =>
              setShut((before) => ({
                ...before,
                [sceneKey]: [...toggled(collapsed, group)].sort(),
              }))
            }
            onIsolate={() => {}}
            lens="query"
            frameToken={`${sceneKey}|${inputKey}|${graph ? graph.nodes.length : 'rest'}`}
          />
          {definition && (
            <RunState
              state={state}
              title={titleOf(definition)}
              result={result}
              error={run.error}
              dimmed={run.isPlaceholderData}
              onRetry={() => void run.refetch()}
            />
          )}
          {around && (
            <RunState
              state={state}
              title={around.label}
              result={undefined}
              error={aroundRun.error}
              dimmed={false}
              onRetry={() => void aroundRun.refetch()}
            />
          )}
          {!definition && measured.isError && isNoAccess(measured.error) && (
            <Centered overlay icon={null}>
              <StateChip state={NO_ACCESS} />
            </Centered>
          )}
          {!definition && measured.isError && !isNoAccess(measured.error) && (
            <Centered
              overlay
              icon={<TriangleAlert className="h-5 w-5 text-warning" aria-hidden />}
              action={
                <button
                  type="button"
                  className={buttonVariants({ variant: 'outline', size: 'xs' })}
                  onClick={() => void measured.refetch()}
                >
                  Retry
                </button>
              }
            >
              <span title={measured.error instanceof Error ? measured.error.message : undefined}>
                The instance could not be measured.
              </span>
            </Centered>
          )}
        </div>
      </div>
      {selected && model && projection && (
        <PanelShell onClose={() => select(undefined)}>
          <DataPanel
            domainId={domainId}
            tab="query"
            model={model}
            identities={NOTHING}
            identity=""
            projection={projection}
            selected={selected}
            pathless
            saveFile={(node, line) =>
              downloadLiveFile(
                { ...reader, node: node.path, property: line.key },
                line.file,
                `${node.label} ${line.label}`,
              )
            }
            onSelect={select}
            onLight={() => {}}
            onIdentity={() => {}}
          />
        </PanelShell>
      )}
      {restClass && (
        <PanelShell onClose={() => select(undefined)}>
          <Page domainId={domainId} data-live-page="class">
            <div className="space-y-4">
              <div>
                <p className="section-label">Class</p>
                <h2 className="text-title font-semibold">{restClass.name}</h2>
                <p className="mt-1 text-body tabular-nums">
                  {restClass.more ? 'More than ' : ''}
                  {countFigure(restClass.nodes)} {restClass.nodes === 1 ? 'Node' : 'Nodes'}
                  <span className="text-muted-foreground"> on {instance}</span>
                </p>
              </div>
              {starting.length > 0 && (
                <div className="space-y-1">
                  <p className="text-label font-medium text-muted-foreground">Queries from it</p>
                  {starting.map((each) => (
                    <button
                      key={each.id}
                      type="button"
                      onClick={() => open(each.id)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body transition-colors hover:bg-accent"
                    >
                      <Search className="h-3.5 w-3.5 shrink-0 text-fn" aria-hidden />
                      <span className="min-w-0 truncate">{titleOf(each)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Page>
        </PanelShell>
      )}
    </div>
  )
}

const EMPTY_SCENE: Scene = { key: 'live:empty', nodes: [], links: [], groups: [], folded: [] }

// ── Over the map: the question, its parameters, what it found ─────────────────────────────────

const CHIP =
  'inline-flex h-7 max-w-64 items-center gap-1.5 rounded-md border bg-card px-2 text-body transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

function GraphBar({
  reader,
  origin,
  definition,
  around,
  fields,
  view,
  measure,
  measuring,
  running,
  graph,
  refusedInput,
  onValue,
  onClose,
}: {
  reader: LiveReader
  origin: string
  definition?: DefinitionLink
  around?: AroundNode
  fields: readonly DefinitionInputField[]
  view: GraphView
  measure: InstanceMeasure | undefined
  measuring: boolean
  running: boolean
  graph: LiveGraph | undefined
  refusedInput: boolean
  onValue: (field: string, values: readonly string[] | undefined, picked?: boolean) => void
  onClose: () => void
}) {
  const { instance } = reader
  const found = graph ? (
    <span title={`${graph.reads} ${graph.reads === 1 ? 'read' : 'reads'} · ${graph.ms} ms`}>
      {countFigure(graph.nodes.length)} {graph.nodes.length === 1 ? 'Node' : 'Nodes'} ·{' '}
      {countFigure(graph.edges.length)} {graph.edges.length === 1 ? 'Edge' : 'Edges'}
      {graph.cut ? ', cut' : ''}
    </span>
  ) : null
  const close = (
    <button
      type="button"
      aria-label={definition ? 'Close the Query' : 'Back to the measure'}
      onClick={onClose}
      className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <X className="h-3.5 w-3.5" aria-hidden />
    </button>
  )
  if (!definition && around)
    return (
      <div
        className="flex h-11 shrink-0 items-center gap-2 border-b px-3 text-body"
        data-live-bar="around"
      >
        <Locate className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="text-muted-foreground">Around</span>
        <span className="min-w-0 truncate font-medium">{around.label}</span>
        <span className="ml-auto flex items-center gap-1.5 tabular-nums text-muted-foreground">
          {running ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-label="Reading" />
          ) : (
            found
          )}
          {close}
        </span>
        <QueryModeSlot />
      </div>
    )
  if (!definition)
    return (
      <div
        className="flex h-11 shrink-0 items-center gap-2 border-b px-3 text-body"
        data-live-bar="measure"
      >
        <Ruler className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="font-medium">Every Class, counted</span>
        {measure && measure.missing.size > 0 && (
          <span
            className="flex items-center gap-1 text-label text-warning"
            title={`${instance} does not declare ${measure.missing.size === 1 ? 'one Class or relationship' : `${measure.missing.size} Classes or relationships`} of the Draft: what it runs predates them.`}
          >
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
            {measure.missing.size} not on {instance}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5 tabular-nums text-muted-foreground">
          {measuring ? (
            <>
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
              <span>Counting on {instance}</span>
            </>
          ) : measure ? (
            <span>
              {measure.more ? 'more than ' : ''}
              {countFigure(measure.nodes)} Nodes · {countFigure(measure.edges)} Edges
            </span>
          ) : null}
        </span>
        <QueryModeSlot />
      </div>
    )
  return (
    <div
      className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-body"
      data-live-bar="query"
    >
      <Search className="h-4 w-4 shrink-0 text-fn" aria-hidden />
      <span className="font-medium" title={definition.doc ?? definition.id}>
        {titleOf(definition)}
      </span>
      {fields.map((field) => (
        <ParamChip
          key={`${definition.id}:${field.name}`}
          reader={reader}
          origin={origin}
          field={field}
          value={view.values[field.name]}
          picked={view.picked[field.name] === true}
          refused={refusedInput}
          onValue={(values, picked) => onValue(field.name, values, picked)}
        />
      ))}
      <span className="ml-auto flex items-center gap-1.5 tabular-nums text-muted-foreground">
        {running ? (
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-label="Running" />
        ) : (
          found
        )}
        {close}
      </span>
      <QueryModeSlot />
    </div>
  )
}

interface Offered {
  id: string
  label: string
}

/** The Nodes a parameter can take, read from the instance; the first is picked for a start. */
function useOffered(reader: LiveReader, classKey: string | undefined, wanted: boolean) {
  return useQuery({
    queryKey: ['live', 'offered', readerKey(reader), classKey ?? ''],
    enabled: wanted && !!classKey,
    staleTime: 30_000,
    retry: (failures, error) => !isNoAccess(error) && failures < 3,
    queryFn: async ({ signal }): Promise<Offered[]> => {
      const page = await liveSourcesOf(reader).finder.nodes({
        classes: [classKey!],
        rules: [],
        order: [],
        size: OFFERED,
        signal,
      })
      return page.nodes
        .filter((node) => node.name !== undefined)
        .map((node) => ({ id: node.id, label: node.name! }))
    },
  })
}

function ParamChip({
  reader,
  origin,
  field,
  value,
  picked,
  refused,
  onValue,
}: {
  reader: LiveReader
  origin: string
  field: DefinitionInputField
  value: readonly string[] | undefined
  picked: boolean
  refused: boolean
  onValue: (values: readonly string[] | undefined, picked?: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  const [typed, setTyped] = useState('')
  const nodes = takesNodes(field)
  const classKey = nodes ? classOfField(field, origin) : undefined
  const held = value ?? []
  // a Node it needs is offered at once, so the Query can run with the first
  const offered = useOffered(reader, classKey, open || (!field.optional && held.length === 0))
  useEffect(() => {
    if (field.optional || held.length > 0 || !offered.data?.[0]) return
    onValue([offered.data[0].id], true)
  }, [field.optional, held.length, offered.data, onValue])

  const labelOf = (id: string) => offered.data?.find((one) => one.id === id)?.label ?? 'a Node'
  const said =
    held.length === 0
      ? field.optional
        ? 'any'
        : 'none'
      : nodes
        ? held.length === 1
          ? labelOf(held[0]!)
          : `${labelOf(held[0]!)} +${held.length - 1}`
        : held[0]!
  const needle = find.trim().toLowerCase()
  const shown = (offered.data ?? []).filter(
    (one) => !needle || one.label.toLowerCase().includes(needle),
  )
  const pick = (id: string) => {
    if (field.kind === 'nodes') {
      const next = held.includes(id) ? held.filter((each) => each !== id) : [...held, id]
      onValue(next.length > 0 ? next : undefined)
      return
    }
    onValue([id])
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-live-param={field.name}
          data-held={held.length > 0 ? '' : undefined}
          className={cn(CHIP, refused && 'border-destructive/60')}
        >
          <span className="shrink-0 text-muted-foreground">{field.name}</span>
          <span
            className={cn(
              'min-w-0 truncate',
              held.length > 0 ? 'font-medium text-foreground' : 'italic text-muted-foreground',
            )}
          >
            {nodes && held.length === 0 && offered.isFetching ? '…' : said}
          </span>
          {picked && held.length > 0 && (
            <Sparkles
              aria-label="picked by the Studio"
              className="h-3 w-3 shrink-0 text-primary/80"
            />
          )}
          <ChevronDown aria-hidden className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="w-80 p-0">
        <div className="space-y-1 border-b px-3 py-2.5">
          <div className="flex items-baseline gap-2">
            <span className="text-body font-medium">{field.name}</span>
            <span className="text-meta text-muted-foreground">
              {field.kind === 'nodes'
                ? 'several Nodes'
                : field.kind === 'node'
                  ? 'one Node'
                  : 'a value'}
              {field.optional ? ' · optional' : ''}
            </span>
          </div>
          {field.doc !== undefined && (
            <p className="text-label leading-relaxed text-muted-foreground">{field.doc}</p>
          )}
          {picked && held.length > 0 && (
            <p className="flex items-start gap-1.5 text-label leading-relaxed">
              <Sparkles aria-hidden className="mt-0.5 h-3 w-3 shrink-0 text-primary/80" />
              <span>Picked for a start: the first the instance lists.</span>
            </p>
          )}
        </div>
        {nodes && classKey ? (
          <>
            {(offered.data?.length ?? 0) > 8 && (
              <label className="flex items-center gap-2 border-b px-3 py-1.5">
                <Search aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <input
                  value={find}
                  onChange={(event) => setFind(event.target.value)}
                  placeholder={`Find among ${countFigure(offered.data?.length ?? 0)}`}
                  className="h-6 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-muted-foreground"
                />
              </label>
            )}
            <div className="max-h-72 overflow-y-auto p-1" role="listbox">
              {offered.isPending ? (
                <div className="space-y-1.5 p-1.5">
                  {[70, 55, 62].map((width) => (
                    <Skeleton key={width} className="h-3" style={{ width: `${width}%` }} />
                  ))}
                </div>
              ) : offered.isError && isNoAccess(offered.error) ? (
                <div className="px-2 py-1.5">
                  <StateChip state={NO_ACCESS} className="text-label" />
                </div>
              ) : offered.isError ? (
                <p className="px-2 py-1.5 text-label text-muted-foreground">
                  The instance did not list its Nodes.
                </p>
              ) : shown.length === 0 ? (
                <p className="px-2 py-1.5 text-label text-muted-foreground">
                  {(offered.data?.length ?? 0) === 0 ? 'The instance holds none.' : 'None matches.'}
                </p>
              ) : (
                shown.map((one) => (
                  <button
                    key={one.id}
                    type="button"
                    role="option"
                    aria-selected={held.includes(one.id)}
                    onClick={() => pick(one.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body transition-colors hover:bg-accent',
                      held.includes(one.id) && 'bg-accent font-medium',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{one.label}</span>
                  </button>
                ))
              )}
            </div>
          </>
        ) : (
          <div className="p-1" role="listbox">
            {field.literals?.map((literal) => (
              <button
                key={String(literal)}
                type="button"
                role="option"
                aria-selected={held[0] === String(literal)}
                onClick={() => {
                  onValue([String(literal)])
                  setOpen(false)
                }}
                className={cn(
                  'flex w-full items-center rounded-md px-2 py-1.5 text-left text-body transition-colors hover:bg-accent',
                  held[0] === String(literal) && 'bg-accent font-medium',
                )}
              >
                {String(literal)}
              </button>
            ))}
            <form
              className={cn(
                'flex items-center gap-1.5 px-2 py-1',
                field.literals && 'mt-1 border-t pt-1.5',
              )}
              onSubmit={(event) => {
                event.preventDefault()
                if (!typed.trim()) return
                onValue([typed.trim()])
                setTyped('')
                setOpen(false)
              }}
            >
              <input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder={field.kind === 'unknown' ? 'A value, or JSON' : 'A value'}
                aria-label={field.name}
                className="h-7 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-muted-foreground"
              />
              <button
                type="submit"
                disabled={!typed.trim()}
                className="h-6 rounded-md px-2 text-label font-medium text-foreground transition-colors hover:bg-accent disabled:text-muted-foreground/60"
              >
                Set
              </button>
            </form>
          </div>
        )}
        {held.length > 0 && field.optional && (
          <div className="border-t p-1">
            <button
              type="button"
              onClick={() => {
                onValue(undefined)
                setOpen(false)
              }}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-body text-muted-foreground transition-colors hover:bg-accent"
            >
              Any: free this parameter
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

// ── States, in place ──────────────────────────────────────────────────────────────────────────

function RunState({
  state,
  title,
  result,
  error,
  dimmed,
  onRetry,
}: {
  state: string
  title: string
  result: LiveQueryResult | undefined
  error: unknown
  dimmed: boolean
  onRetry: () => void
}) {
  const reason =
    result && !result.ok ? result.error : error instanceof Error ? error.message : undefined
  const retry = (
    <button
      type="button"
      className={buttonVariants({ variant: 'outline', size: 'xs' })}
      onClick={onRetry}
    >
      Retry
    </button>
  )
  if (state === 'running')
    return dimmed ? (
      <div className="pointer-events-none absolute inset-0 bg-background/50" aria-hidden />
    ) : (
      <Centered
        overlay
        icon={<LoaderCircle className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden />}
      >
        Reading {title}
      </Centered>
    )
  if (state === 'asking')
    return (
      <Centered overlay icon={<Search className="h-5 w-5 text-muted-foreground" aria-hidden />}>
        Choose what it asks, above.
      </Centered>
    )
  if (state === 'empty')
    return (
      <Centered
        overlay
        icon={<CircleSlash className="h-5 w-5 text-muted-foreground" aria-hidden />}
      >
        Nothing: the Query answers no Node here.
      </Centered>
    )
  if (state === 'denied')
    return (
      <Centered overlay icon={null}>
        <StateChip state={NO_ACCESS} {...(reason ? { 'data-reason': reason } : {})} />
      </Centered>
    )
  if (state === 'refused')
    return (
      <Centered
        overlay
        icon={<ShieldX className="h-5 w-5 text-destructive" aria-hidden />}
        action={retry}
      >
        <span title={reason}>Refused by the instance.</span>
      </Centered>
    )
  if (state === 'undeclared')
    return (
      <Centered overlay icon={<TriangleAlert className="h-5 w-5 text-warning" aria-hidden />}>
        <span title={reason}>
          The instance runs an older version: it lacks a Class this Query reads.
        </span>
      </Centered>
    )
  if (state === 'differs')
    return (
      <Centered overlay icon={<CloudOff className="h-5 w-5 text-muted-foreground" aria-hidden />}>
        <span title={reason}>Not the installed version.</span>
      </Centered>
    )
  if (state === 'input')
    return (
      <Centered overlay icon={<TriangleAlert className="h-5 w-5 text-warning" aria-hidden />}>
        <span title={reason}>The Query refuses this input.</span>
      </Centered>
    )
  if (state === 'build' || state === 'error')
    return (
      <Centered
        overlay
        icon={<TriangleAlert className="h-5 w-5 text-warning" aria-hidden />}
        action={retry}
      >
        <span className="line-clamp-3 [overflow-wrap:anywhere]" title={reason}>
          {state === 'build' ? 'The Query does not build.' : 'The read failed.'}
          {reason ? <span className="block text-label text-muted-foreground">{reason}</span> : null}
        </span>
      </Centered>
    )
  return null
}

function Centered({
  icon,
  action,
  overlay = false,
  children,
}: {
  icon: ReactNode
  action?: ReactNode
  overlay?: boolean
  children: ReactNode
}) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col items-center justify-center gap-2 p-6 text-center text-body text-foreground',
        overlay ? 'absolute inset-0 z-10 bg-background' : 'h-full',
      )}
    >
      {icon}
      <div className="max-w-sm">{children}</div>
      {action}
    </div>
  )
}

function LevelSkeleton() {
  return (
    <div className="flex h-full" data-testid="live-graph" data-state="loading">
      <div className="w-56 shrink-0 space-y-2 border-r p-3">
        {[80, 65, 72, 58, 70].map((width) => (
          <Skeleton key={width} className="h-3.5" style={{ width: `${width}%` }} />
        ))}
      </div>
      <div className="flex-1" />
    </div>
  )
}
