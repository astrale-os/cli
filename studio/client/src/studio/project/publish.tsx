/**
 * Publish, for the whole Project: one button that counts the Domains whose Draft differs from
 * what is published, and one dialog that takes the chosen ones together. Domains that cannot go
 * without each other are chosen together.
 *
 * Each chosen Domain publishes through the real path of one (`../workspace/publish`): a fresh look
 * taken when the dialog opens, its guards, the Studio server's refusals (publishing off among
 * them), the platform's stream. The batch publishes them in dependency order and stops at the
 * first that is not published (`./publish-batch`). Closing the dialog never stops a run.
 */

import type { ChangeReport } from '@shared/contracts/versions'

import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, CircleSlash, Loader2, Upload, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { versionsApi, versionsKeys } from '@/lib/api'
import { answerLifetime } from '@/lib/domain-queries'
import { cn } from '@/lib/utils'

import type { SceneBadge } from '../scene/types'
import type { DomainFacts } from '../workspace/facts'

import { domainIconsOf, valueOf } from '../workspace/facts'
import { Callout } from '../workspace/header'
import { DomainGlyph, DomainIcons } from '../workspace/marks'
import {
  IDLE_PUBLISH,
  lookFailureWords,
  type ProgressLine,
  type PublishState,
  type PublishStream,
  refusalAdvice,
  resultSentences,
  runPublish,
  takeLook,
  usePublishRuns,
} from '../workspace/publish'
import { sourceMark } from '../workspace/use-facts'
import { counted, domainName, gitSentence, joined, relationSentence } from '../workspace/words'
import {
  type Candidate,
  candidatesOf,
  draftBadge,
  publishedOf,
  requiredBy,
  without,
  withRequired,
} from './draft'
import { DraftChanges, StateWord } from './parts'
import {
  type BatchChoice,
  type BatchRow,
  batchGate,
  batchRequest,
  NO_BATCH_CHOICE,
  publishInOrder,
  publishOrder,
  stopSentence,
  usePublishBatch,
} from './publish-batch'
import { useProjectView } from './store'
import { useProjectFacts } from './use-project'

/** Fresh looks taken at once when the dialog opens: each asks the registry and the platform. */
const LOOKS_AT_ONCE = 2

/** In the header, in Build: how many Domains there are to publish; nothing when there are none. */
export function PublishButton({ publish }: { publish?: PublishStream }) {
  const { domains } = useProjectFacts()
  const publishing = useProjectView((state) => state.publishing)
  const openPublish = useProjectView((state) => state.openPublish)
  const closePublish = useProjectView((state) => state.closePublish)
  const running = usePublishBatch((state) => state.phase === 'running')
  const candidates = useMemo(() => candidatesOf(domains), [domains])
  const icons = useMemo(() => domainIconsOf(domains), [domains])
  return (
    <DomainIcons value={icons}>
      {(candidates.length > 0 || running) && (
        <Button
          size="sm"
          className="h-8 gap-1.5"
          onClick={() => openPublish()}
          data-testid="publish-button"
        >
          {running ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {running ? 'Publishing' : 'Publish'}
          {!running && <span className="tabular-nums opacity-80">{candidates.length}</span>}
        </Button>
      )}
      <PublishDialog
        domains={domains}
        candidates={candidates}
        open={publishing !== false}
        only={publishing === false ? undefined : publishing.only}
        onOpenChange={(open) => (open ? openPublish() : closePublish())}
        {...(publish ? { publish } : {})}
      />
    </DomainIcons>
  )
}

/** Takes one Domain's fresh look through the machine of one, and keeps it as its change report. */
async function lookAt(
  domain: DomainFacts,
  queryClient: QueryClient,
): Promise<ChangeReport | undefined> {
  const id = domain.summary.id
  const dispatch = usePublishRuns.getState().dispatch
  const answer = await takeLook(
    async () => {
      const fresh = await versionsApi.changes(id, true)
      // the look is also the change report the panel shows
      queryClient.setQueryData(
        [...versionsKeys.changes(id), sourceMark(valueOf(domain.local))],
        fresh,
      )
      return fresh
    },
    (action) => dispatch(id, action),
  )
  usePublishBatch.getState().looked(id, Date.now())
  return answer?.status === 'ok' ? answer.value : undefined
}

/** The run, in module scope: closing the dialog unmounts nothing it needs. */
async function runBatch(input: {
  rows: readonly BatchRow[]
  order: readonly Candidate[]
  choice: BatchChoice
  domains: readonly DomainFacts[]
  publish: PublishStream
  queryClient: QueryClient
}) {
  const batch = usePublishBatch.getState()
  if (batch.phase === 'running') return
  batch.start([...input.order])
  const runs = usePublishRuns.getState()
  const current = (id: string) => usePublishRuns.getState().runs[id] ?? IDLE_PUBLISH
  const reviewed = Object.fromEntries(
    input.rows.flatMap((row) => (row.report ? [[row.id, row.report] as const] : [])),
  )
  const result = await publishInOrder(
    input.order.map((one) => one.id),
    reviewed,
    {
      turn: (id) => usePublishBatch.getState().turn(id),
      now: () => Date.now(),
      lookedAt: (id) => usePublishBatch.getState().lookedAt[id] ?? 0,
      relook: (id) => {
        const domain = input.domains.find((one) => one.summary.id === id)
        return domain ? lookAt(domain, input.queryClient) : Promise.resolve(undefined)
      },
      publish: async (id) => {
        const state = current(id)
        const row = input.rows.find((one) => one.id === id)
        if (state.phase !== 'review' || !row) return state.phase
        const request = batchRequest({ ...row, report: state.report }, input.choice)
        await runPublish(
          input.publish,
          id,
          request,
          (action) => runs.dispatch(id, action),
          () => current(id),
        )
        return current(id).phase
      },
    },
  )
  usePublishBatch.getState().finish(result.stop)
  // a Publish that ran changed the registry: every remote fact is read again
  void input.queryClient.invalidateQueries({ queryKey: ['versions'] })
  void input.queryClient.invalidateQueries({ queryKey: ['registry'] })
}

function PublishDialog({
  domains,
  candidates,
  open,
  only,
  onOpenChange,
  publish = versionsApi.publish,
}: {
  domains: readonly DomainFacts[]
  candidates: readonly Candidate[]
  open: boolean
  /** opened from one Domain: it is chosen, with what it cannot go without */
  only: string | undefined
  onOpenChange: (open: boolean) => void
  /** the stream to publish over; the Studio server's by default */
  publish?: PublishStream
}) {
  const queryClient = useQueryClient()
  const batch = usePublishBatch()
  const runs = usePublishRuns((state) => state.runs)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [choice, setChoice] = useState<BatchChoice>(NO_BATCH_CHOICE)
  const [unfolded, setUnfolded] = useState<string>()
  const asked = useRef(new Set<string>())
  const registry = useQuery({
    queryKey: versionsKeys.registryDomains,
    queryFn: versionsApi.registryDomains,
    ...answerLifetime(60_000),
    retry: false,
    enabled: open,
  }).data

  const domainOf = (id: string) => domains.find((domain) => domain.summary.id === id)
  const look = (ids: readonly string[]) => {
    const fresh = ids.filter((id) => !asked.current.has(id))
    for (const id of fresh) asked.current.add(id)
    let next = 0
    const worker = async () => {
      while (next < fresh.length) {
        const domain = domainOf(fresh[next++]!)
        if (domain) await lookAt(domain, queryClient)
      }
    }
    for (let at = 0; at < Math.min(LOOKS_AT_ONCE, fresh.length); at += 1) void worker()
  }
  const lookAgain = (ids: readonly string[]) => {
    for (const id of ids) asked.current.delete(id)
    look(ids)
  }

  // Each opening outside a run starts a review: what can go is chosen, and its looks are taken.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a late answer never undoes a choice
  useEffect(() => {
    if (!open || usePublishBatch.getState().phase === 'running') return
    usePublishBatch.getState().reset()
    asked.current = new Set()
    setUnfolded(undefined)
    setChoice((before) => ({
      ...NO_BATCH_CHOICE,
      ...(before.environment ? { environment: before.environment } : {}),
    }))
    const first = only ? withRequired(candidates, [only]) : new Set(candidates.map((one) => one.id))
    setChosen(first)
    look([...first])
  }, [open])

  const reviewing = batch.phase === 'review'
  const order = reviewing ? publishOrder(candidates, chosen) : batch.rows
  const rowOf = (one: Candidate): BatchRow => {
    const state = runs[one.id] ?? IDLE_PUBLISH
    const domain = domainOf(one.id)
    return {
      id: one.id,
      origin: one.origin,
      ...(state.phase === 'review' && batch.lookedAt[one.id] !== undefined
        ? { report: state.report }
        : state.phase === 'look-failed'
          ? { unlooked: { failed: state.failure.message } }
          : { unlooked: { looking: true as const } }),
      local: domain ? valueOf(domain.local) : undefined,
      relation: domain ? valueOf(domain.standing)?.relation : undefined,
    }
  }
  const rows = order.map(rowOf)
  const gate = batchGate(rows, choice)
  const toggle = (one: Candidate) => {
    if (!reviewing) return
    const next = chosen.has(one.id)
      ? without(candidates, chosen, one.id)
      : withRequired(candidates, [...chosen, one.id])
    setChosen(next)
    look([...next])
  }
  const confirm = () => {
    if (!reviewing || !gate.ready) return
    void runBatch({ rows, order, choice, domains, publish, queryClient })
  }
  // a new phase replaces the controls under the focus: it moves to the footer's last action
  const footer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open || batch.phase === 'review') return
    ;[...(footer.current?.querySelectorAll<HTMLElement>('[data-publish-footer] button') ?? [])]
      .at(-1)
      ?.focus()
  }, [open, batch.phase])
  const shown = reviewing ? candidates : batch.rows
  const stoppedAt = batch.stop ? batch.rows.findIndex((one) => one.id === batch.stop!.id) : -1

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="publish-dialog"
        data-publish-dialog={batch.phase}
        className="max-h-[min(88vh,760px)] max-w-[32rem] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          // Esc closes the dialog; a run goes on, and the button says so
          event.stopPropagation()
        }}
      >
        <DialogHeader className="px-5 pb-3 pt-4">
          <DialogTitle>Publish</DialogTitle>
          <DialogDescription className="sr-only">
            Each chosen Domain is deployed or reused, verified and tagged in the registry, in the
            order the Domains need each other. Nothing runs until you confirm.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto border-y">
          {shown.length === 0 ? (
            <p className="px-5 py-4 text-[13px] text-muted-foreground">
              Every Domain is as published.
            </p>
          ) : (
            <ul>
              {shown.map((one, index) => (
                <Row
                  key={one.id}
                  candidate={one}
                  domain={domainOf(one.id)}
                  state={runs[one.id] ?? IDLE_PUBLISH}
                  row={rows.find((row) => row.id === one.id)}
                  problems={gate.problems[one.id] ?? []}
                  {...(reviewing
                    ? {
                        chosen: chosen.has(one.id),
                        neededBy: requiredBy(candidates, chosen, one.id),
                        onToggle: () => toggle(one),
                        onLookAgain: () => lookAgain([one.id]),
                      }
                    : {
                        step:
                          batch.current === one.id
                            ? 'turn'
                            : stoppedAt >= 0 && index > stoppedAt
                              ? 'not-run'
                              : batch.phase === 'done' ||
                                  index < order.findIndex((each) => each.id === batch.current)
                                ? 'ended'
                                : 'waiting',
                      })}
                  open={unfolded === one.id}
                  onUnfold={() => setUnfolded((now) => (now === one.id ? undefined : one.id))}
                />
              ))}
            </ul>
          )}
        </div>
        <div ref={footer} className="space-y-3 px-5 py-3">
          {reviewing ? (
            <Review
              gate={gate}
              rows={rows}
              choice={choice}
              onChoose={(next) => setChoice((before) => ({ ...before, ...next }))}
              onConfirm={confirm}
              onLookAgain={() => lookAgain([...chosen])}
              onCancel={() => onOpenChange(false)}
              registry={registry?.status === 'ok' ? registry.value.admin : undefined}
            />
          ) : (
            <Outcome onClose={() => onOpenChange(false)} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Under the list while reviewing: the choices every chosen Domain shares, then the confirmation. */
function Review({
  gate,
  rows,
  choice,
  onChoose,
  onConfirm,
  onLookAgain,
  onCancel,
  registry,
}: {
  gate: ReturnType<typeof batchGate>
  rows: readonly BatchRow[]
  choice: BatchChoice
  onChoose: (choice: Partial<BatchChoice>) => void
  onConfirm: () => void
  onLookAgain: () => void
  onCancel: () => void
  registry: string | undefined
}) {
  const typedId = useId()
  const missingId = useId()
  const dirty = rows.filter((row) => gate.dirty.includes(row.id))
  const noCommit = dirty.some((row) => row.local?.git === null)
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        onConfirm()
      }}
    >
      {gate.environments.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="radiogroup"
          aria-label="Environment"
        >
          <span className="text-[12.5px] text-muted-foreground">to</span>
          {gate.environments.map((environment) => (
            <label
              key={environment}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1 text-[13px] transition-colors focus-within:ring-2 focus-within:ring-ring/40',
                choice.environment === environment
                  ? 'border-primary bg-primary/6'
                  : 'hover:bg-accent',
              )}
            >
              <input
                type="radio"
                name="publish-environment"
                value={environment}
                checked={choice.environment === environment}
                onChange={() => onChoose({ environment })}
                className="accent-primary"
              />
              <span className="font-mono">{environment}</span>
            </label>
          ))}
          {registry && (
            <span
              className="ml-auto min-w-0 truncate text-[12px] text-muted-foreground"
              title={`The Project's registry: ${registry}`}
            >
              {registry}
            </span>
          )}
        </div>
      )}

      {dirty.length > 0 && (
        <label className="flex cursor-pointer items-start gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={choice.allowDirty}
            onChange={(event) => onChoose({ allowDirty: event.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 accent-primary"
          />
          <span>
            {noCommit && dirty.length === 1
              ? `Publish ${domainName(dirty[0]!.origin)} without recording a commit`
              : `Publish the uncommitted changes of ${joined(dirty.map((row) => domainName(row.origin)))} as they are`}{' '}
            <span className="font-mono text-[12px] text-muted-foreground">(--allow-dirty)</span>
          </span>
        </label>
      )}

      {gate.word !== '' && (
        <div className="space-y-1.5">
          <label htmlFor={typedId} className="block text-[13px]">
            Type <span className="font-mono font-medium">{gate.word}</span> to confirm
          </label>
          <input
            id={typedId}
            value={choice.typed}
            onChange={(event) => onChoose({ typed: event.target.value })}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={gate.ready ? undefined : missingId}
            className="h-9 w-full rounded-md border bg-transparent px-3 font-mono text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            placeholder={gate.word}
          />
        </div>
      )}
      {!gate.ready && gate.missing.length > 0 && (
        <ul
          id={missingId}
          aria-live="polite"
          className="space-y-0.5 text-[12px] text-muted-foreground"
        >
          {gate.missing.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2" data-publish-footer>
        <Button type="button" size="sm" variant="ghost" className="mr-auto" onClick={onLookAgain}>
          Take a fresh look
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!gate.ready} data-action="confirm-publish">
          <Upload />
          {rows.length === 1 && rows[0]!.report
            ? `Publish ${rows[0]!.report.declared}${choice.environment ? ` to ${choice.environment}` : ''}`
            : `Publish ${counted(rows.length, 'Domain')}${choice.environment ? ` to ${choice.environment}` : ''}`}
        </Button>
      </div>
    </form>
  )
}

/** Under the list once the run starts: where it stands, then how it ended, and why. */
function Outcome({ onClose }: { onClose: () => void }) {
  const batch = usePublishBatch()
  const runs = usePublishRuns((state) => state.runs)
  const published = batch.rows.filter((one) => runs[one.id]?.phase === 'published')
  const stopped = batch.stop
  const at = stopped ? batch.rows.findIndex((one) => one.id === stopped.id) : -1
  const stoppedState = stopped ? runs[stopped.id] : undefined
  const running = batch.phase === 'running'
  const currentName = domainName(batch.rows.find((one) => one.id === batch.current)?.origin ?? '')
  return (
    <div className="space-y-3">
      {running ? (
        <p role="status" aria-live="polite" className="text-[13px]">
          Publishing {currentName}…{' '}
          <span className="text-muted-foreground">Closing this dialog does not stop it.</span>
        </p>
      ) : (
        <div
          role="status"
          className="space-y-1.5 text-[13px] leading-relaxed"
          data-publish-outcome={stopped ? 'stopped' : 'published'}
        >
          {published.length > 0 && (
            <p className="font-medium">{counted(published.length, 'Domain')} published.</p>
          )}
          {stopped && at >= 0 && (
            <p>{stopSentence(stopped, batch.rows[at]!.origin, batch.rows.length - at - 1)}</p>
          )}
          {stoppedState?.phase === 'refused' && (
            <Callout>
              <span className="font-medium">{refusalAdvice(stoppedState.refusal).headline}</span>{' '}
              {refusalAdvice(stoppedState.refusal).remedy}{' '}
              <span className="text-muted-foreground">
                Nothing ran: the Studio refused before publishing.
              </span>
            </Callout>
          )}
          {stoppedState?.phase === 'failed' && (
            <Callout>The platform did not publish it: {stoppedState.message}</Callout>
          )}
          {stoppedState?.phase === 'error' && (
            <Callout>
              The Publish stream broke. Whether the platform finished is not known: read the
              registry again before publishing again.
            </Callout>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2" data-publish-footer>
        <Button size="sm" variant={running ? 'outline' : 'default'} onClick={onClose}>
          {running ? 'Close' : 'Done'}
        </Button>
      </div>
    </div>
  )
}

type Step = 'waiting' | 'turn' | 'ended' | 'not-run'

/** A Domain's word in the run: where its own Publish stands. */
function runBadge(state: PublishState, step: Step): SceneBadge | undefined {
  if (step === 'not-run') return { label: 'not run', tone: 'muted' }
  if (step === 'waiting') return undefined
  switch (state.phase) {
    case 'looking':
      return { label: 'looking again…', tone: 'muted' }
    case 'starting':
    case 'running':
      return { label: 'publishing…', tone: 'node' }
    case 'published':
      return { label: 'published', tone: 'success', dot: true }
    case 'refused':
      return {
        label: 'refused',
        tone: 'warning',
        dot: true,
        title: refusalAdvice(state.refusal).headline,
      }
    case 'failed':
      return { label: 'failed', tone: 'warning', dot: true, title: state.message }
    case 'error':
      return { label: 'not known', tone: 'warning', dot: true, title: 'The Publish stream broke' }
    case 'look-failed':
      return { label: 'no change report', tone: 'warning', dot: true }
    default:
      return step === 'turn' ? { label: 'publishing…', tone: 'node' } : undefined
  }
}

function Row({
  candidate,
  domain,
  state,
  row,
  problems,
  chosen,
  neededBy,
  onToggle,
  onLookAgain,
  step,
  open,
  onUnfold,
}: {
  candidate: Candidate
  domain: DomainFacts | undefined
  state: PublishState
  row: BatchRow | undefined
  problems: readonly string[]
  chosen?: boolean
  neededBy?: readonly Candidate[]
  onToggle?: () => void
  onLookAgain?: () => void
  step?: Step
  open: boolean
  onUnfold: () => void
}) {
  const { id, origin, draft } = candidate
  const name = domainName(origin)
  const reviewing = step === undefined
  const badge = reviewing ? draftBadge(draft) : runBadge(state, step)
  const published = publishedOf(draft)
  const version = row?.report?.declared ?? candidate.next
  const looking = reviewing && chosen && row?.unlooked !== undefined && 'looking' in row.unlooked
  return (
    <li
      data-publish-row={origin}
      data-chosen={chosen || undefined}
      data-step={step ?? (chosen ? 'chosen' : 'left')}
      {...(!reviewing && state.phase !== 'idle' ? { 'data-publish-result': state.phase } : {})}
      {...(!reviewing && state.phase === 'refused' ? { 'data-refusal': state.refusal.error } : {})}
      className="border-b last:border-b-0"
    >
      <div className="flex h-11 items-center gap-2.5 px-5 text-[13px] transition-colors hover:bg-accent/40">
        {reviewing ? (
          <input
            type="checkbox"
            checked={chosen}
            onChange={onToggle}
            aria-label={`Publish ${name}`}
            className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
          />
        ) : (
          <StepMark state={state} step={step} />
        )}
        <button
          type="button"
          aria-expanded={open}
          onClick={onUnfold}
          className="group flex h-full min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <DomainGlyph origin={origin} className="h-4 w-4" />
          <span
            className={cn('truncate font-medium', reviewing && !chosen && 'text-muted-foreground')}
          >
            {name}
          </span>
          {badge && <StateWord badge={badge} />}
          <ChevronRight
            aria-hidden
            className={cn(
              'h-3 w-3 shrink-0 text-muted-foreground/60 transition-transform group-hover:text-foreground',
              open && 'rotate-90',
            )}
          />
          {neededBy && neededBy.length > 0 && (
            <span
              title={`${joined(neededBy.map((one) => domainName(one.origin)))} cannot go without it`}
              data-needed-by={neededBy.map((one) => one.origin).join(' ')}
              className="min-w-0 truncate text-[12px] text-muted-foreground"
            >
              with {joined(neededBy.map((one) => domainName(one.origin)))}
            </span>
          )}
        </button>
        {looking ? (
          <Loader2
            aria-label="Taking a fresh look"
            className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground"
          />
        ) : chosen && problems.length > 0 ? (
          <span
            className="shrink-0 text-[12px] text-warning"
            title={problems.join(' ')}
            data-problem=""
          >
            can't go yet
          </span>
        ) : (
          <span className="shrink-0 tabular-nums">
            {published && <span className="text-muted-foreground">{published} → </span>}
            <span className={!reviewing || chosen ? 'font-medium' : 'text-muted-foreground'}>
              {version}
            </span>
          </span>
        )}
      </div>
      {open && (
        <div className="space-y-2 pb-3 pl-[2.9rem] pr-5">
          {reviewing ? (
            <>
              {problems.length > 0 && (
                <ul className="space-y-0.5 text-[12px] text-warning">
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              )}
              {state.phase === 'look-failed' && (
                <LookFailed state={state} origin={origin} onLookAgain={onLookAgain} />
              )}
              {row?.relation?.kind === 'behind' && domain && valueOf(domain.standing) && (
                <Callout>{relationSentence(row.relation, valueOf(domain.standing)!.local)}</Callout>
              )}
              {row &&
                row.local !== undefined &&
                (row.local.git === null || row.local.git.dirty) && (
                  <p className="text-[12px] text-muted-foreground">{gitSentence(row.local.git)}</p>
                )}
              <DraftChanges domainId={id} draft={draft} limit={8} />
            </>
          ) : (
            <RunDetails state={state} origin={origin} />
          )}
        </div>
      )}
    </li>
  )
}

function StepMark({ state, step }: { state: PublishState; step: Step | undefined }) {
  if (step === 'not-run')
    return (
      <CircleSlash aria-label="Not run" className="h-4 w-4 shrink-0 text-muted-foreground/60" />
    )
  if (step === 'waiting') return <span aria-hidden className="h-4 w-4 shrink-0" />
  if (state.phase === 'published')
    return <Check aria-label="Published" className="h-4 w-4 shrink-0 text-success" />
  if (
    state.phase === 'failed' ||
    state.phase === 'refused' ||
    state.phase === 'error' ||
    state.phase === 'look-failed'
  )
    return <X aria-label="Not published" className="h-4 w-4 shrink-0 text-warning" />
  return <Loader2 aria-label="Publishing" className="h-4 w-4 shrink-0 animate-spin text-primary" />
}

function LookFailed({
  state,
  origin,
  onLookAgain,
}: {
  state: Extract<PublishState, { phase: 'look-failed' }>
  origin: string
  onLookAgain?: (() => void) | undefined
}) {
  const words = lookFailureWords(state.failure, origin)
  return (
    <div className="space-y-1.5" role="alert">
      <p className="text-[12.5px]">
        {words.headline} {words.remedy}
      </p>
      <p className="break-words text-[12px] text-muted-foreground">{state.failure.message}</p>
      {onLookAgain && (
        <Button type="button" size="sm" variant="outline" onClick={onLookAgain}>
          Look again
        </Button>
      )}
    </div>
  )
}

/** One Domain's own Publish, as its row unfolds: what the platform said, and how it ended. */
function RunDetails({ state, origin }: { state: PublishState; origin: string }) {
  switch (state.phase) {
    case 'published':
      return (
        <div className="space-y-2">
          <div className="space-y-0.5 text-[12.5px] leading-relaxed">
            {resultSentences(state.result).map((sentence, index) => (
              <p key={index}>{sentence}</p>
            ))}
          </div>
          <Progress lines={state.lines} unrelayed={state.unrelayedLines} />
        </div>
      )
    case 'failed':
      return (
        <div className="space-y-2">
          <p className="text-[12.5px]">
            The platform did not publish {state.report.declared}: {state.message}{' '}
            <span className="text-muted-foreground">(exit code {state.exitCode})</span>
          </p>
          <Progress lines={state.lines} unrelayed={state.unrelayedLines} />
        </div>
      )
    case 'refused': {
      const advice = refusalAdvice(state.refusal)
      return (
        <div className="space-y-1">
          <p className="text-[12.5px]">
            <span className="font-medium">{advice.headline}</span> {advice.remedy}
          </p>
          <p className="break-words text-[12px] text-muted-foreground">{state.refusal.message}</p>
        </div>
      )
    }
    case 'error':
      return (
        <div className="space-y-2">
          <p className="text-[12.5px]">
            The Publish stream broke: {state.message}. Whether the platform finished is not known:
            read the registry again before publishing again.
          </p>
          <Progress lines={state.lines} />
        </div>
      )
    case 'starting':
    case 'running':
      return <Progress lines={state.phase === 'running' ? state.lines : []} />
    case 'look-failed':
      return <LookFailed state={state} origin={origin} />
    default:
      return <p className="text-[12.5px] text-muted-foreground">Not run.</p>
  }
}

const LINE_TONE: Record<ProgressLine['tone'], string> = {
  step: 'text-foreground/80',
  warning: 'text-warning',
  refusal: 'text-destructive',
}

const LINE_MARK: Record<ProgressLine['tone'], string> = { step: '›', warning: '!', refusal: '✗' }

/** The platform's own lines, as it marked them. */
function Progress({ lines, unrelayed }: { lines: readonly ProgressLine[]; unrelayed?: number }) {
  if (lines.length === 0 && !unrelayed) return null
  return (
    <div className="space-y-1">
      <ol
        role="log"
        aria-live="polite"
        aria-label="Publish progress"
        className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border bg-muted/30 px-3 py-2 font-mono text-[12px]"
      >
        {lines.map((line, index) => (
          <li key={index} className={cn('break-words', LINE_TONE[line.tone])}>
            <span aria-hidden className="mr-1.5">
              {LINE_MARK[line.tone]}
            </span>
            {line.line}
          </li>
        ))}
      </ol>
      {unrelayed ? (
        <p className="text-[11px] text-muted-foreground">
          {counted(unrelayed, 'other output line')} of adapters and tools{' '}
          {unrelayed === 1 ? 'was' : 'were'} not relayed.
        </p>
      ) : null}
    </div>
  )
}
