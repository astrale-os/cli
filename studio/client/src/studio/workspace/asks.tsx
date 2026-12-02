/**
 * What asks the author to act, as the Project panel lists it: one row per cause, its Domains'
 * icons, their name or their count, and its state in a word or two. Opened, a row says the rest:
 * its sentence and what ends it, the command that does, the reason the registry or the platform
 * gave, the read again, and each Domain it concerns, to select on the map.
 */

import { ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'

import { cn } from '@/lib/utils'

import type { Ask, AskedDomain } from './words'

import { Section } from '../inspector/parts'
import { SelectLine } from './header'
import { DomainGlyph, WORKSPACE_SECTIONS } from './marks'
import { domainNodeId } from './project'
import { RetryButton } from './remote'
import { askState } from './words'

/** How many of an ask's Domains its closed row draws the icon of. */
const ICONS_SHOWN = 3

export function AsksSection({
  asks,
  onSelect,
  onReadAgain,
}: {
  asks: readonly Ask[]
  onSelect: (id: string) => void
  /** Reads every registry fact of these Domains again, past every cache. */
  onReadAgain: (domainIds: readonly string[]) => Promise<unknown>
}) {
  return (
    <Section
      label="Asks for action"
      kind={WORKSPACE_SECTIONS.attention}
      count={asks.length}
      data-workspace-section="attention"
    >
      <ul className="-mx-1.5 space-y-0.5">
        {asks.map((ask) => (
          <li key={ask.key}>
            <AskRow ask={ask} onSelect={onSelect} onReadAgain={onReadAgain} />
          </li>
        ))}
      </ul>
    </Section>
  )
}

function AskRow({
  ask,
  onSelect,
  onReadAgain,
}: {
  ask: Ask
  onSelect: (id: string) => void
  onReadAgain: (domainIds: readonly string[]) => Promise<unknown>
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const [only, ...rest] = ask.domains
  const several = rest.length > 0
  const domainIds = ask.domains.map((domain) => domain.domainId)
  return (
    <div data-workspace-ask={ask.key} data-open={open || undefined}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          open && 'bg-accent/40',
        )}
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
        />
        <AskIcons domains={ask.domains} />
        <span className="min-w-0 flex-1 truncate font-medium">
          {several ? `${ask.domains.length} Domains` : only?.name}
        </span>
        <State tone={ask.tone}>{askState(ask)}</State>
      </button>
      {open && (
        <div
          id={id}
          data-workspace-ask-detail=""
          className="space-y-2 pb-2.5 pl-[30px] pr-1.5 pt-1 text-[12.5px] leading-relaxed"
        >
          <p>
            {ask.sentence}
            {ask.remedy && <span className="text-muted-foreground"> {ask.remedy}</span>}
          </p>
          {ask.command && (
            <code
              data-remote-command=""
              className="block w-fit select-all rounded border bg-background px-1.5 py-0.5 font-mono text-[12px]"
            >
              {ask.command}
            </code>
          )}
          {ask.reason && <Reason reason={ask.reason} code={ask.code} />}
          {ask.readAgain && <RetryButton onRetry={() => onReadAgain(domainIds)} />}
          <ul aria-label="Domains" className="space-y-0.5 border-t border-border/60 pt-1.5">
            {ask.domains.map((domain) => (
              <li key={domain.domainId}>
                <AskedLine domain={domain} code={ask.code} onSelect={onSelect} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** One Domain an opened ask concerns: selected on the map at a click. */
function AskedLine({
  domain,
  code,
  onSelect,
}: {
  domain: AskedDomain
  code?: string
  onSelect: (id: string) => void
}) {
  return (
    <>
      <SelectLine
        onSelect={() => onSelect(domainNodeId(domain.domainId))}
        data-workspace-ask-domain={domain.domainId}
        trailing="→"
      >
        <DomainGlyph origin={domain.origin} className="mr-1.5" />
        <span className="font-medium">{domain.name}</span>
        {domain.detail && (
          <span className="ml-1.5 text-[12px] text-muted-foreground">{domain.detail}</span>
        )}
      </SelectLine>
      {domain.reason && <Reason reason={domain.reason} code={code} />}
    </>
  )
}

/** The registry's or the platform's own words, as they gave them. */
function Reason({ reason, code }: { reason: string; code?: string }) {
  return (
    <p data-workspace-ask-reason="" className="break-words text-[12px] text-muted-foreground">
      <span className="text-foreground/80">“{reason}”</span>
      {code && <span className="ml-1.5 font-mono text-[11px]">{code}</span>}
    </p>
  )
}

/** The icons of an ask's first Domains, overlapping. */
function AskIcons({ domains }: { domains: readonly AskedDomain[] }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center -space-x-1">
      {domains.slice(0, ICONS_SHOWN).map((domain) => (
        <span
          key={domain.domainId}
          className="grid h-[18px] w-[18px] place-items-center rounded-[5px] bg-background ring-1 ring-border/70"
        >
          <DomainGlyph origin={domain.origin} />
        </span>
      ))}
    </span>
  )
}

/** A state in a word or two: a dot in its tone, then its words. */
function State({ tone, children }: { tone: Ask['tone']; children: string }) {
  return (
    <span
      data-workspace-ask-state={tone}
      className={cn(
        'inline-flex max-w-[55%] shrink-0 items-center gap-1.5 text-[12px]',
        tone === 'warning' ? 'text-warning' : 'text-muted-foreground',
      )}
    >
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{children}</span>
    </span>
  )
}
