/**
 * Live's Access tab: what an identity of the instance may read, traverse and call on the open
 * Domain's real Nodes, as the instance answers that identity (`./access-model.ts`).
 *
 * The identity is View as's: until it names someone, the instance's root, the user's own; once it
 * does, every read here is that identity's own, through the Kernel's impersonation, set beside the
 * same read as the root. Its Classes with how many of their Nodes it reads; a Class's Nodes, a page
 * at a time, each marked; a Node's values, the relationships it reaches along, and the Methods it
 * may call on it. An identity the instance refuses to be viewed as is said so, once: what it may
 * read is not known.
 */

import type { LiveReader, LiveSeen } from '@shared/contracts/live'

import { IdentityAvatar } from '@astrale-os/ui/identity-finder'
import { CHECKS_LIMIT, rootReader } from '@shared/contracts/live'
import { liveSource } from '@shared/contracts/source'
import { errorMessage } from '@shared/error-message'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  ChevronsUpDown,
  Contrast,
  EyeOff,
  ScrollText,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { bundleQueryOptions } from '@/lib/domain-queries'
import { useLiveInstanceName } from '@/lib/hooks'
import { cn } from '@/lib/utils'

import { DataMark, OUTCOME_MARKS } from '../data/marks'
import { ClassGlyph } from '../inspector/marks'
import { useProjectView, type Viewer } from '../project/store'
import { useLiveInstance } from '../project/use-project'
import {
  type Basis,
  type CallPlan,
  callPlans,
  callVerdict,
  classOf,
  countWords,
  type LiveOutcome,
  type LiveVerdict,
  reachVerdicts,
  readVerdict,
  rootCallVerdict,
  shareVerdict,
} from './access-model'
import { isNoAccess, isViewRefused, type LiveCount, liveSourcesOf } from './sources'
import { stepsAround } from './steps'
import { ViewAs } from './view-as'

/** Nodes a page of a Class lists. */
const PAGE = 25
/** How far a Class's Nodes are counted. */
const UP_TO = 1_000

/**
 * The installed Schema of the open Domain, as the instance's root reads it: which Classes, Methods
 * and relationships exist is the Domain's, not the identity's, and one that cannot read the Schema
 * is still asked what it may do.
 */
function useInstalledSchema(domainId: string, instance: string) {
  return useQuery(bundleQueryOptions(domainId, liveSource(instance)))
}

const MARKS: Record<LiveOutcome, Parameters<typeof DataMark>[0]['mark']> = {
  ...OUTCOME_MARKS,
  partly: { glyph: Contrast, tone: 'warning', word: 'Partly' },
}

const BASIS: Record<Basis, { glyph: typeof ShieldCheck; word: string; hint: string }> = {
  kernel: {
    glyph: ShieldCheck,
    word: 'Instance',
    hint: 'Answered by the instance, as this identity',
  },
  schema: {
    glyph: ScrollText,
    word: 'Schema',
    hint: 'Read from the installed Schema; the instance did not confirm it',
  },
}

/** A read the identity is refused outright: it reads none of what was asked. */
const NOTHING_SEEN: LiveSeen = { nodes: {}, complete: true }

export function LiveAccess({ domainId, origin }: { domainId: string; origin: string }) {
  const instance = useLiveInstanceName()
  const viewer = useProjectView((state) =>
    state.viewer?.instance === instance ? state.viewer : undefined,
  )
  if (!instance) return <Centered>Choose an instance for Live.</Centered>
  // another Domain or instance is read afresh, from its first Class; with no one chosen, as the root
  return (
    <AccessAs
      key={`${instance}\u0000${domainId}`}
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

function Legend({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-3 text-label text-muted-foreground', className)}>
      {(Object.keys(MARKS) as LiveOutcome[]).map((outcome) => (
        <span key={outcome} className="inline-flex items-center gap-1">
          <DataMark mark={MARKS[outcome]} className="h-3.5 w-3.5" />
          {MARKS[outcome].word}
        </span>
      ))}
      <span aria-hidden className="h-3.5 w-px bg-border" />
      {(Object.keys(BASIS) as Basis[]).map((basis) => (
        <BasisMark key={basis} basis={basis} labelled />
      ))}
    </div>
  )
}

function BasisMark({ basis, labelled = false }: { basis: Basis; labelled?: boolean }) {
  const { glyph: Glyph, word, hint } = BASIS[basis]
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          data-basis={basis}
          aria-label={`${word}: ${hint}`}
          className="inline-flex cursor-help items-center gap-1 rounded-sm text-label text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <Glyph className="h-3.5 w-3.5" aria-hidden />
          {labelled && word}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{hint}</TooltipContent>
    </Tooltip>
  )
}

/** A verdict where it stands: its glyph, and its few words on hover or beside it. */
function Verdict({
  verdict,
  words = false,
  className,
}: {
  verdict: LiveVerdict
  words?: boolean
  className?: string
}) {
  return (
    <span
      data-outcome={verdict.outcome}
      className={cn('inline-flex min-w-0 items-center gap-1.5', className)}
    >
      <DataMark
        mark={MARKS[verdict.outcome]}
        title={verdict.why}
        className="h-3.5 w-3.5 shrink-0"
      />
      {words && <span className="truncate text-label text-muted-foreground">{verdict.why}</span>}
      {verdict.basis === 'schema' && <BasisMark basis="schema" />}
    </span>
  )
}

function Failed({ error }: { error: unknown }) {
  return (
    <p
      data-testid="access-failed"
      title={errorMessage(error)}
      className="flex items-center gap-1.5 px-3 py-2 text-label font-medium text-warning"
    >
      <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
      Couldn’t read the instance
    </p>
  )
}

function Rows({ count = 4 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-2 px-3 py-2" aria-busy>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-5 w-full" />
      ))}
    </div>
  )
}

function Heading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-label font-medium text-muted-foreground">
      <span className="truncate">{children}</span>
      {aside && <span className="ml-auto flex items-center gap-1.5">{aside}</span>}
    </div>
  )
}

// ── As one identity ──────────────────────────────────────────────────────────────────────────

function AccessAs({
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
  const root = useMemo(() => rootReader(instance), [instance])
  const as = viewer?.id
  const reader = useMemo<LiveReader>(
    () => (as === undefined ? root : { instance, as }),
    [instance, as, root],
  )
  const classes = useQuery({
    queryKey: ['live', 'access', 'classes', instance, origin],
    staleTime: 60_000,
    queryFn: ({ signal }) => liveSourcesOf(root).finder.classes({ domain: origin, signal }),
  })
  const refused = useRefusal(reader)
  const [chosen, setChosen] = useState<string>()
  const cls = chosen ?? classes.data?.[0]?.key
  // a Node picked stands only under the identity, Class and Domain it was picked in: another one
  // reads another Node, from the render that switches, never the last one under the new Class
  const [picked, setPicked] = useState<{ id: string; as?: string; cls: string; origin: string }>()
  const node =
    picked && picked.as === as && picked.cls === cls && picked.origin === origin
      ? picked.id
      : undefined
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="live-access"
      data-viewer={as ?? 'root'}
    >
      <div className="flex h-11 shrink-0 items-center gap-3 border-b px-3">
        <span className="text-label text-muted-foreground">As</span>
        <IdentityButton instance={instance} origin={origin} viewer={viewer} />
        <span className="ml-auto" />
        <Legend className="max-lg:hidden" />
      </div>
      {refused !== undefined && viewer ? (
        <Refused name={viewer.name} why={refused} />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(10rem,15rem)_minmax(0,1fr)_minmax(16rem,24rem)] max-md:grid-cols-1 max-md:overflow-y-auto">
          <section aria-label="Classes" className="flex min-h-0 flex-col border-r max-md:border-b">
            <Heading aside={<span>reads</span>}>Classes</Heading>
            <div className="min-h-0 flex-1 overflow-y-auto pb-24">
              {classes.isPending ? (
                <Rows />
              ) : classes.isError ? (
                <Failed error={classes.error} />
              ) : classes.data.length === 0 ? (
                <p className="px-3 py-2 text-label text-muted-foreground">No Classes of Nodes</p>
              ) : (
                classes.data.map((each) => (
                  <ClassRow
                    key={each.key}
                    classKey={each.key}
                    name={each.name}
                    domainId={domainId}
                    root={root}
                    reader={reader}
                    current={each.key === cls}
                    onPick={() => setChosen(each.key)}
                  />
                ))
              )}
            </div>
          </section>
          <section aria-label="Nodes" className="flex min-h-0 flex-col border-r max-md:border-b">
            {cls && (
              <Nodes
                key={`${cls}\n${as ?? ''}`}
                classKey={cls}
                name={classes.data?.find((each) => each.key === cls)?.name ?? cls}
                root={root}
                reader={reader}
                current={node}
                onPick={(id) => setPicked({ id, as, cls, origin })}
              />
            )}
          </section>
          <section aria-label="Node" className="flex min-h-0 flex-col">
            {cls && node ? (
              <NodePanel
                key={`${node}\n${as ?? ''}`}
                domainId={domainId}
                classKey={cls}
                id={node}
                root={root}
                reader={reader}
              />
            ) : (
              <Centered>Pick a Node</Centered>
            )}
          </section>
        </div>
      )}
    </div>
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

/** What is not known of an identity the instance refuses to be viewed as, and why on hover. */
function Refused({ name, why }: { name: string; why: string }) {
  return (
    <div className="grid min-h-0 flex-1 place-items-center p-6">
      <Tooltip>
        <TooltipTrigger asChild>
          <p
            tabIndex={0}
            data-testid="access-refused"
            aria-description={why}
            className="inline-flex cursor-help items-center gap-2 rounded-md text-title font-semibold text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <EyeOff className="h-5 w-5 shrink-0" aria-hidden />
            Can’t view as {name}
          </p>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-80">
          {why}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

/** How many Nodes of a Class `reader` counts, up to `UP_TO`. */
function useCount(reader: LiveReader, classKey: string) {
  return useQuery({
    queryKey: ['live', 'access', 'count', reader.instance, reader.as ?? '', classKey],
    staleTime: 60_000,
    retry: (failures, error) => !isNoAccess(error) && !isViewRefused(error) && failures < 2,
    queryFn: async ({ signal }): Promise<LiveCount> => {
      try {
        return await liveSourcesOf(reader).graph.count({ nodes: [classKey], upTo: UP_TO, signal })
      } catch (error) {
        if (isNoAccess(error)) return { value: 0, more: false }
        throw error
      }
    },
  })
}

function ClassRow({
  classKey,
  name,
  domainId,
  root,
  reader,
  current,
  onPick,
}: {
  classKey: string
  name: string
  domainId: string
  root: LiveReader
  reader: LiveReader
  current: boolean
  onPick: () => void
}) {
  const bundle = useInstalledSchema(domainId, reader.instance).data
  const all = useCount(root, classKey)
  const seen = useCount(reader, classKey)
  const icon = classOf(bundle, classKey)?.icon
  const verdict = all.data && seen.data ? shareVerdict(all.data, seen.data) : undefined
  return (
    <button
      type="button"
      aria-pressed={current}
      data-access-class={classKey}
      onClick={onPick}
      className={cn(
        'flex h-8 w-full items-center gap-2 px-3 text-left text-body transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40',
        current ? 'bg-accent text-foreground' : 'text-foreground/90 hover:bg-accent/60',
      )}
    >
      <ClassGlyph
        link={{ target: '', name, open: false, ...(icon ? { icon } : {}) }}
        className="text-name"
      />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {all.isError || seen.isError ? (
        <span title={errorMessage(all.error ?? seen.error)} className="inline-flex">
          <TriangleAlert className="h-3.5 w-3.5 text-warning" aria-label="Not counted" />
        </span>
      ) : !all.data || !seen.data ? (
        <Skeleton className="h-3.5 w-10" />
      ) : (
        <span className="inline-flex items-center gap-1.5 text-label tabular-nums text-muted-foreground">
          {verdict && <Verdict verdict={verdict} />}
          <span title={verdict?.why ?? 'None on the instance'}>
            {all.data.value === 0 ? '0' : `${countWords(seen.data)}/${countWords(all.data)}`}
          </span>
        </span>
      )}
    </button>
  )
}

/** A Class's Nodes as the root lists them, a page at a time, each marked as `reader` reads it. */
function Nodes({
  classKey,
  name,
  root,
  reader,
  current,
  onPick,
}: {
  classKey: string
  name: string
  root: LiveReader
  reader: LiveReader
  current: string | undefined
  onPick: (id: string) => void
}) {
  const pages = useInfiniteQuery({
    queryKey: ['live', 'access', 'nodes', reader.instance, reader.as ?? '', classKey],
    initialPageParam: undefined as string | undefined,
    staleTime: 60_000,
    queryFn: async ({ pageParam, signal }) => {
      const page = await liveSourcesOf(root).finder.nodes({
        classes: [classKey],
        rules: [],
        order: [],
        size: PAGE,
        ...(pageParam === undefined ? {} : { after: pageParam }),
        signal,
      })
      let seen = NOTHING_SEEN
      if (page.nodes.length > 0)
        try {
          seen = await liveSourcesOf(reader).graph.seen({
            ids: page.nodes.map((node) => node.id),
            signal,
          })
        } catch (error) {
          if (!isNoAccess(error)) throw error
        }
      return { nodes: page.nodes, next: page.next, seen }
    },
    getNextPageParam: (last) => last.next,
  })
  const rows = pages.data?.pages.flatMap((page) =>
    page.nodes.map((node) => ({ node, verdict: readVerdict(page.seen, node.id) })),
  )
  return (
    <>
      <Heading>{name}</Heading>
      <div className="min-h-0 flex-1 overflow-y-auto pb-24" data-testid="access-nodes">
        {pages.isPending ? (
          <Rows count={6} />
        ) : pages.isError ? (
          <Failed error={pages.error} />
        ) : rows!.length === 0 ? (
          <p className="px-3 py-2 text-label text-muted-foreground">No {name} on the instance</p>
        ) : (
          <>
            {rows!.map(({ node, verdict }) => (
              <button
                key={node.id}
                type="button"
                aria-pressed={node.id === current}
                data-access-node={node.id}
                data-outcome={verdict.outcome}
                onClick={() => onPick(node.id)}
                className={cn(
                  'flex h-8 w-full items-center gap-2 px-3 text-left text-body transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40',
                  node.id === current ? 'bg-accent' : 'hover:bg-accent/60',
                )}
              >
                <Verdict verdict={verdict} />
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    node.name === undefined && 'italic text-muted-foreground',
                  )}
                >
                  {node.name ?? 'Unnamed'}
                </span>
              </button>
            ))}
            {pages.hasNextPage && (
              <button
                type="button"
                disabled={pages.isFetchingNextPage}
                onClick={() => void pages.fetchNextPage()}
                className="mx-3 mt-1 h-7 rounded-md px-2 text-label font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-60"
              >
                {pages.isFetchingNextPage ? 'Reading…' : 'Show more'}
              </button>
            )}
          </>
        )}
      </div>
    </>
  )
}

const shortValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

/** One Node, as `reader` may read, traverse and call it. */
function NodePanel({
  domainId,
  classKey,
  id,
  root,
  reader,
}: {
  domainId: string
  classKey: string
  id: string
  root: LiveReader
  reader: LiveReader
}) {
  const schema = useInstalledSchema(domainId, reader.instance)
  const bundle = schema.data
  const key = [reader.instance, reader.as ?? '', id]
  const detail = useQuery({
    queryKey: ['live', 'access', 'node', reader.instance, id],
    staleTime: 60_000,
    queryFn: ({ signal }) => liveSourcesOf(root).finder.node({ id, signal }),
  })
  const seen = useQuery({
    queryKey: ['live', 'access', 'seen', ...key],
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      try {
        return await liveSourcesOf(reader).graph.seen({ ids: [id], values: true, signal })
      } catch (error) {
        if (isNoAccess(error)) return NOTHING_SEEN
        throw error
      }
    },
  })
  const steps = useMemo(() => (bundle ? stepsAround(bundle, classKey) : []), [bundle, classKey])
  const reach = useQuery({
    queryKey: ['live', 'access', 'reach', ...key, steps],
    enabled: bundle !== undefined,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const [all, reached] = await Promise.all([
        liveSourcesOf(root).graph.reach({ id, steps, signal }),
        liveSourcesOf(reader)
          .graph.reach({ id, steps, signal })
          .catch((error: unknown) => {
            if (isNoAccess(error)) return null
            throw error
          }),
      ])
      return reachVerdicts(all, reached)
    },
  })
  const { plans, checks } = useMemo(
    () => callPlans(bundle, classOf(bundle, classKey), id),
    [bundle, classKey, id],
  )
  // the root is admitted to every Method before any Policy: nothing to ask the Kernel
  const asRoot = reader.as === undefined
  const decided = useQuery({
    queryKey: ['live', 'access', 'can', ...key, checks],
    enabled: bundle !== undefined && !asRoot,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      // a batch the instance takes at most so many of: a large Class's Methods ask in several
      const batches = []
      for (let at = 0; at < checks.length; at += CHECKS_LIMIT)
        batches.push(checks.slice(at, at + CHECKS_LIMIT))
      const answers = await Promise.all(
        batches.map((batch) => liveSourcesOf(reader).graph.can({ checks: batch, signal })),
      )
      return answers.flat()
    },
  })
  const read = seen.data ? readVerdict(seen.data, id) : undefined
  const held = seen.data?.nodes[id]
  const withheld = new Set(held?.withheld ?? [])
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-24" data-testid="access-node" data-node={id}>
      <div className="px-3 pb-1 pt-3">
        <div className="truncate text-body font-medium text-foreground">
          {detail.data?.name ?? (detail.isPending ? '…' : 'Unnamed')}
        </div>
      </div>

      <Heading aside={read && <Verdict verdict={read} words />}>Read</Heading>
      {seen.isPending || detail.isPending ? (
        <Rows count={3} />
      ) : seen.isError ? (
        <Failed error={seen.error} />
      ) : held === undefined ? null : (
        <dl className="flex flex-col px-3" data-testid="access-values">
          {(detail.data?.properties ?? []).map((property) => (
            <div
              key={property.key}
              data-property={property.key}
              data-withheld={withheld.has(property.key) ? 'true' : undefined}
              className="flex min-h-7 items-baseline gap-3 py-0.5 text-body"
            >
              <dt className="w-28 shrink-0 truncate text-label text-muted-foreground">
                {property.label}
              </dt>
              <dd className="min-w-0 flex-1 truncate">
                {withheld.has(property.key) ? (
                  <span className="inline-flex items-center gap-1 text-label text-muted-foreground">
                    <EyeOff className="h-3.5 w-3.5" aria-hidden />
                    Withheld
                  </span>
                ) : (
                  shortValue(held.values?.[property.key])
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}

      <Heading>Traverse</Heading>
      {schema.isError ? (
        <Failed error={schema.error} />
      ) : reach.isPending ? (
        <Rows count={2} />
      ) : reach.isError ? (
        <Failed error={reach.error} />
      ) : reach.data.length === 0 ? (
        <p className="px-3 text-label text-muted-foreground">No Edges from it</p>
      ) : (
        <ul className="flex flex-col px-3" data-testid="access-reach">
          {reach.data.map(({ step, verdict }) => {
            const { via, direction } = steps[step]!
            const Arrow = direction === 'outgoing' ? ArrowRight : ArrowLeft
            return (
              <li
                key={step}
                data-relationship={via}
                data-outcome={verdict.outcome}
                className="flex h-7 items-center gap-2 text-body"
              >
                <Arrow className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 truncate">
                  {via.slice(via.indexOf(':class.') + ':class.'.length)}
                </span>
                <Verdict verdict={verdict} words className="ml-auto justify-end" />
              </li>
            )
          })}
        </ul>
      )}

      <Heading>Call</Heading>
      {schema.isError ? (
        <Failed error={schema.error} />
      ) : schema.isPending ? (
        <Rows count={2} />
      ) : plans.length === 0 ? (
        <p className="px-3 text-label text-muted-foreground">No Methods</p>
      ) : asRoot ? (
        <Calls plans={plans} verdictOf={rootCallVerdict} />
      ) : decided.isPending ? (
        <Rows count={Math.min(plans.length, 3)} />
      ) : decided.isError ? (
        <Failed error={decided.error} />
      ) : (
        <Calls plans={plans} verdictOf={(plan) => callVerdict(plan, decided.data)} />
      )}
    </div>
  )
}

/** Each Method a Node may be called on, with its verdict. */
function Calls({
  plans,
  verdictOf,
}: {
  plans: readonly CallPlan[]
  verdictOf: (plan: CallPlan) => LiveVerdict
}) {
  return (
    <ul className="flex flex-col px-3" data-testid="access-calls">
      {plans.map((plan) => {
        const verdict = verdictOf(plan)
        return (
          <li
            key={plan.name}
            data-method={plan.name}
            data-outcome={verdict.outcome}
            data-basis={verdict.basis}
            className="flex h-7 items-center gap-2 text-body"
          >
            <span className="min-w-0 truncate font-mono text-label">{plan.name}</span>
            {plan.static && (
              <span className="shrink-0 text-meta text-muted-foreground">static</span>
            )}
            <Verdict verdict={verdict} words className="ml-auto justify-end" />
          </li>
        )
      })}
    </ul>
  )
}
