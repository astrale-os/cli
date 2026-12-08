/**
 * A Class's Nodes as someone reads them, where Access's Inspector opens a Class: the instance's own
 * answers, through the Kernel's impersonation, set beside the root's. Its Nodes a page at a time,
 * each marked; a Node's values (those withheld said so), the relationships it reaches along, and
 * the Methods it may be called on (`../access-model.ts`).
 */

import type { LiveReader, LiveSeen } from '@shared/contracts/live'

import { CHECKS_LIMIT, readerKey, rootReader } from '@shared/contracts/live'
import { liveSource } from '@shared/contracts/source'
import { errorMessage } from '@shared/error-message'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  Contrast,
  EyeOff,
  ScrollText,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'

import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { bundleQueryOptions } from '@/lib/domain-queries'
import { cn } from '@/lib/utils'

import { DataMark, OUTCOME_MARKS } from '../../data/marks'
import {
  type Basis,
  callPlans,
  type CallPlan,
  callVerdict,
  classOf,
  countWords,
  type LiveOutcome,
  type LiveVerdict,
  reachVerdicts,
  readVerdict,
  rootCallVerdict,
  shareVerdict,
} from '../access-model'
import { isNoAccess, isViewRefused, type LiveCount, liveSourcesOf } from '../sources'
import { stepsAround } from '../steps'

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
      <div className="flex flex-col" data-testid="access-nodes">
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
    <div className="flex flex-col" data-testid="access-node" data-node={id}>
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

/** A Class's Nodes, as `reader` reads them, and one of them opened. */
export function ClassNodes({
  domainId,
  classKey,
  name,
  reader,
}: {
  domainId: string
  classKey: string
  name: string
  reader: LiveReader
}) {
  const root = useMemo(() => rootReader(reader.instance), [reader.instance])
  // a Node picked stands only under the reader and Class it was picked in: another one reads
  // another Node, from the render that switches, never the last one under the new Class
  const [picked, setPicked] = useState<{ id: string; reader: string; classKey: string }>()
  const node =
    picked && picked.reader === readerKey(reader) && picked.classKey === classKey
      ? picked.id
      : undefined
  const all = useCount(root, classKey)
  const seen = useCount(reader, classKey)
  const share = all.data && seen.data ? shareVerdict(all.data, seen.data) : undefined
  return (
    <div className="-mx-3 flex flex-col" data-testid="access-class-nodes" data-class={classKey}>
      <Heading
        aside={
          share &&
          all.data &&
          seen.data && (
            <span
              className="inline-flex items-center gap-1.5 tabular-nums"
              data-testid="access-share"
            >
              <Verdict verdict={share} />
              {all.data.value === 0 ? '0' : `${countWords(seen.data)}/${countWords(all.data)}`}
            </span>
          )
        }
      >
        {node ? (
          <button
            type="button"
            onClick={() => setPicked(undefined)}
            className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
            Every {name}
          </button>
        ) : (
          `Nodes read`
        )}
      </Heading>
      {node ? (
        <NodePanel
          key={`${node}\n${reader.as ?? ''}`}
          domainId={domainId}
          classKey={classKey}
          id={node}
          root={root}
          reader={reader}
        />
      ) : (
        <Nodes
          key={`${classKey}\n${reader.as ?? ''}`}
          classKey={classKey}
          name={name}
          root={root}
          reader={reader}
          current={node}
          onPick={(id) => setPicked({ id, reader: readerKey(reader), classKey })}
        />
      )}
    </div>
  )
}
