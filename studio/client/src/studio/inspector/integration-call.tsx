/**
 * An Integration, and a call to one, as a panel draws it: the contract in bold, the operation, the
 * Provider quieter after them — or `provider unknown`, outlined — and at most one small mark of
 * what another attempt may do. The words and the marks are those of `schema/integrations`, which
 * the canvas and the Index read too.
 */
import { ArrowLeftRight, Cloud, type LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

import { GLYPHS } from '../canvas/glyphs'
import { TONE_COLOR, TONE_TEXT } from '../canvas/tones'
import {
  callWords,
  type IntegrationCall,
  type ProviderWords,
  RETRY_MARKS,
  RETRY_WORDS,
  type RetrySafety,
} from '../schema/integrations'
import { CallableName } from './parts'

/** What a Provider wears where no logo of its own is known: the service it stands for. */
export const PROVIDER_GLYPH: LucideIcon = Cloud

/** What an Integration's operation wears: an exchange with its Provider. */
export const OPERATION_GLYPH: LucideIcon = ArrowLeftRight

/**
 * What backs an Integration, as a chip: its glyph and declared name, or `provider unknown`,
 * outlined.
 */
export function ProviderChip({ provider }: { provider: ProviderWords }) {
  return (
    <span
      data-provider={provider.known ? provider.name : ''}
      title={provider.title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 text-label font-medium leading-[18px] whitespace-nowrap',
        provider.known
          ? 'border-border bg-muted/70 text-foreground/85'
          : 'border-dashed border-muted-foreground/60 text-muted-foreground',
      )}
    >
      {provider.known && <PROVIDER_GLYPH aria-hidden className="size-3 shrink-0 opacity-70" />}
      {provider.name}
    </span>
  )
}

/**
 * What another attempt of an operation may do, as a badge at a row's edge: its mark and a word or
 * two, in its hue, on a wash of it; nothing for a safe one. Said in full on hover.
 */
export function RetryBadge({ retry, title }: { retry: RetrySafety; title: string }) {
  const mark = RETRY_MARKS[retry]
  const words = RETRY_WORDS[retry]
  if (mark === undefined || words === undefined) return null
  const Glyph = mark.glyph === undefined ? undefined : GLYPHS[mark.glyph]
  const color = TONE_COLOR[mark.tone]
  return (
    <span
      title={title}
      data-retry={retry}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 text-meta font-semibold leading-[18px]',
        TONE_TEXT[mark.tone],
      )}
      style={{
        borderColor: `color-mix(in oklch, ${color} 30%, transparent)`,
        background: `color-mix(in oklch, ${color} 9%, transparent)`,
      }}
    >
      {Glyph === undefined ? (
        <span aria-hidden>{mark.text}</span>
      ) : (
        <Glyph aria-hidden className="size-3 shrink-0" strokeWidth={2.25} />
      )}
      {words}
    </span>
  )
}

/**
 * What another attempt of an operation may do, as one small mark in its hue: none for a safe one.
 * Said in full on hover.
 */
function RetrySign({ retry, title }: { retry: RetrySafety; title: string }) {
  const mark = RETRY_MARKS[retry]
  if (mark === undefined) return null
  const Glyph = mark.glyph === undefined ? undefined : GLYPHS[mark.glyph]
  return (
    <span
      role="img"
      aria-label={title}
      title={title}
      data-retry={retry}
      className="ml-[0.35em] inline-grid h-[1em] w-[1em] place-items-center align-[-0.15em] text-label font-semibold leading-none"
      style={{ color: TONE_COLOR[mark.tone] }}
    >
      {Glyph === undefined ? mark.text : <Glyph aria-hidden className="h-full w-full" />}
    </span>
  )
}

/**
 * A call to an Integration operation, on one line: `Git repository · readChanges · GitHub`, the
 * contract opening the Integration, the Provider quieter, the retry mark last.
 */
export function IntegrationCallLine({
  call,
  title,
  domainId,
}: {
  call: IntegrationCall
  /** what another attempt may do, said in full */
  title: string
  domainId: string
}) {
  return (
    <p data-integration-call={callWords(call)} className="text-body leading-relaxed">
      <CallableName
        target={call.target}
        name={call.contract}
        glyph="integration"
        domainId={domainId}
      />
      <span className="text-muted-foreground"> · </span>
      <span>{call.operation}</span>
      <span className="text-muted-foreground"> · </span>
      <span
        data-provider={call.provider.known ? call.provider.name : ''}
        title={call.provider.title}
        className={cn('text-label text-muted-foreground', !call.provider.known && 'italic')}
      >
        {call.provider.name}
      </span>
      <RetrySign retry={call.retry} title={title} />
    </p>
  )
}
