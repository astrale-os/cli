/**
 * Publish, for the whole Project: one button that counts the Domains whose Draft differs from
 * what is published, and one dialog that takes the chosen ones together. Domains that cannot go
 * without each other are chosen together. Nothing is published yet: the run is simulated.
 */

import { useQuery } from '@tanstack/react-query'
import { Check, ChevronRight, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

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

import { domainIconsOf } from '../workspace/facts'
import { DomainGlyph, DomainIcons } from '../workspace/marks'
import { counted, domainName, joined } from '../workspace/words'
import {
  type Candidate,
  candidatesOf,
  draftBadge,
  publishedOf,
  requiredBy,
  without,
  withRequired,
} from './draft'
import { simulate } from './fixtures'
import { DraftChanges, StateWord } from './parts'
import { useProjectView } from './store'
import { useProjectFacts } from './use-project'

/** In the header, in Build: how many Domains there are to publish; nothing when there are none. */
export function PublishButton() {
  const { domains } = useProjectFacts()
  const open = useProjectView((state) => state.publishing)
  const setOpen = useProjectView((state) => state.setPublishing)
  const candidates = useMemo(() => candidatesOf(domains), [domains])
  const icons = useMemo(() => domainIconsOf(domains), [domains])
  return (
    <DomainIcons value={icons}>
      {candidates.length > 0 && (
        <Button
          size="sm"
          className="h-8 gap-1.5"
          onClick={() => setOpen(true)}
          data-testid="publish-button"
        >
          Publish
          <span className="tabular-nums opacity-80">{candidates.length}</span>
        </Button>
      )}
      <PublishDialog candidates={candidates} open={open} onOpenChange={setOpen} />
    </DomainIcons>
  )
}

type Run = { at: number; order: readonly Candidate[] }

function PublishDialog({
  candidates,
  open,
  onOpenChange,
}: {
  candidates: readonly Candidate[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const markPublished = useProjectView((state) => state.markPublished)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [unfolded, setUnfolded] = useState<string>()
  const [run, setRun] = useState<Run>()
  const registry = useQuery({
    queryKey: versionsKeys.registryDomains,
    queryFn: versionsApi.registryDomains,
    ...answerLifetime(60_000),
    retry: false,
    enabled: open,
  }).data

  // everything that can go is chosen each time the dialog opens
  // biome-ignore lint/correctness/useExhaustiveDependencies: a late answer never undoes a choice
  useEffect(() => {
    if (!open) return
    setUnfolded(undefined)
    setChosen(new Set(candidates.filter((one) => !one.held).map((one) => one.id)))
  }, [open])

  const rows = run ? run.order : candidates
  const toggle = (one: Candidate) =>
    setChosen((now) =>
      now.has(one.id)
        ? without(candidates, now, one.id)
        : withRequired(candidates, [...now, one.id]),
    )
  const publish = async () => {
    // what others need goes first
    const order = candidates
      .filter((one) => chosen.has(one.id))
      .sort(
        (left, right) =>
          withRequired(candidates, [left.id]).size - withRequired(candidates, [right.id]).size,
      )
    for (let at = 0; at < order.length; at += 1) {
      setRun({ at, order })
      await simulate(450)
    }
    setRun({ at: order.length, order })
    await simulate(450)
    onOpenChange(false)
    setRun(undefined)
    markPublished(Object.fromEntries(order.map((one) => [one.id, one.next])))
    toast.success(`${counted(order.length, 'Domain')} published`, {
      description: 'Prototype: nothing left this machine. Reload to start again.',
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !run && onOpenChange(next)}>
      <DialogContent
        data-testid="publish-dialog"
        className="max-w-[30rem] gap-0 p-0"
        hideClose={run !== undefined}
      >
        <DialogHeader className="px-5 pb-3 pt-4">
          <DialogTitle>Publish</DialogTitle>
          <DialogDescription className="sr-only">
            The Domains that differ from what is published, and the version each would get.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-[min(26rem,60vh)] overflow-y-auto border-y">
          {rows.map((one, index) => (
            <Row
              key={one.id}
              candidate={one}
              chosen={chosen.has(one.id)}
              neededBy={requiredBy(candidates, chosen, one.id)}
              open={unfolded === one.id}
              onUnfold={() => setUnfolded((now) => (now === one.id ? undefined : one.id))}
              onToggle={() => toggle(one)}
              {...(run
                ? {
                    step: index < run.at ? 'done' : index === run.at ? 'running' : 'waiting',
                  }
                : {})}
            />
          ))}
        </ul>
        <div className="flex items-center gap-2 px-5 py-3">
          {registry?.status === 'ok' && (
            <span
              className="min-w-0 truncate text-[12px] text-muted-foreground"
              title={`The Project's registry: ${registry.value.admin}`}
            >
              to {registry.value.admin}
            </span>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={run !== undefined}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={chosen.size === 0 || run !== undefined}
            onClick={publish}
            data-testid="publish-confirm"
          >
            {run && <Loader2 className="animate-spin" />}
            Publish {counted(chosen.size, 'Domain')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Row({
  candidate,
  chosen,
  neededBy,
  open,
  onUnfold,
  onToggle,
  step,
}: {
  candidate: Candidate
  chosen: boolean
  neededBy: readonly Candidate[]
  open: boolean
  onUnfold: () => void
  onToggle: () => void
  step?: 'waiting' | 'running' | 'done'
}) {
  const { id, origin, draft, next, held } = candidate
  const name = domainName(origin)
  const badge = draftBadge(draft)
  const published = publishedOf(draft)
  return (
    <li
      data-publish-row={origin}
      data-chosen={chosen || undefined}
      className="border-b last:border-b-0"
    >
      <div className="flex h-11 items-center gap-2.5 px-5 text-[13px] transition-colors hover:bg-accent/40">
        {step === undefined ? (
          <input
            type="checkbox"
            checked={chosen}
            disabled={held !== undefined}
            onChange={onToggle}
            aria-label={`Publish ${name}`}
            className="h-4 w-4 shrink-0 cursor-pointer accent-primary disabled:cursor-default"
          />
        ) : step === 'done' ? (
          <Check aria-label="Published" className="h-4 w-4 shrink-0 text-success" />
        ) : step === 'running' ? (
          <Loader2 aria-label="Publishing" className="h-4 w-4 shrink-0 animate-spin text-primary" />
        ) : (
          <span aria-hidden className="h-4 w-4 shrink-0" />
        )}
        <button
          type="button"
          aria-expanded={open}
          onClick={onUnfold}
          className="group flex h-full min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <DomainGlyph origin={origin} className="h-4 w-4" />
          <span className={cn('truncate font-medium', !chosen && 'text-muted-foreground')}>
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
          {neededBy.length > 0 && (
            <span
              title={`${joined(neededBy.map((one) => domainName(one.origin)))} cannot go without it`}
              data-needed-by={neededBy.map((one) => one.origin).join(' ')}
              className="min-w-0 truncate text-[12px] text-muted-foreground"
            >
              with {joined(neededBy.map((one) => domainName(one.origin)))}
            </span>
          )}
        </button>
        {held ? (
          <span
            title="Publishing needs a committed state"
            className="shrink-0 text-[12px] text-warning"
          >
            {held}
          </span>
        ) : (
          <span className="shrink-0 tabular-nums">
            {published && <span className="text-muted-foreground">{published} → </span>}
            <span className={chosen ? 'font-medium' : 'text-muted-foreground'}>{next}</span>
          </span>
        )}
      </div>
      {open && (
        <div className="pb-3 pl-[2.9rem] pr-5">
          <DraftChanges domainId={id} draft={draft} limit={8} />
        </div>
      )}
    </li>
  )
}
