/**
 * An Integration, and a call to one, as a panel draws it: its Provider's mark and name, the
 * operation, its contract quieter after them — its contract and `provider unknown` where no
 * Provider is known — and at most one small mark of what another attempt may do. The words and
 * the marks are those of `schema/integrations`, which the canvas and the Index read too.
 */
import { ArrowLeftRight, Cloud, type LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

import { GLYPHS } from '../canvas/glyphs'
import { TONE_COLOR, TONE_TEXT } from '../canvas/tones'
import { ProviderMark } from '../provider-mark'
import {
  callWords,
  type IntegrationCall,
  type ProviderWords,
  RETRY_MARKS,
  RETRY_WORDS,
  type RetrySafety,
} from '../schema/integrations'
import { CallableName } from './parts'

/** What the Provider section of an Integration's page wears: the service it stands for. */
export const PROVIDER_GLYPH: LucideIcon = Cloud

/** What an Integration's operation wears: an exchange with its Provider. */
export const OPERATION_GLYPH: LucideIcon = ArrowLeftRight

/**
 * An Integration's mark, at `size` pixels: its Provider's (`ProviderMark`), its icon or its
 * initials, or the filler.
 */
export function IntegrationMark({
  provider,
  size,
  className,
}: {
  provider: ProviderWords
  size: number
  className?: string
}) {
  return (
    <ProviderMark
      {...(provider.known ? { name: provider.name } : {})}
      {...(provider.known && provider.icon !== undefined ? { icon: provider.icon } : {})}
      size={size}
      {...(className === undefined ? {} : { className })}
    />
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
 * A call to an Integration operation, on one line: `GitHub · readChanges · Git repository`, the
 * Provider's mark and name opening the Integration, the contract quieter, the retry mark last.
 * Where no Provider is known: `Git repository · readChanges · provider unknown`.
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
        name={call.title}
        glyph="integration"
        mark={
          <IntegrationMark
            provider={call.provider}
            size={16}
            className="mr-[0.4em] align-[-0.2em]"
          />
        }
        domainId={domainId}
      />
      <span className="text-muted-foreground"> · </span>
      <span>{call.operation}</span>
      <span className="text-muted-foreground"> · </span>
      <span
        data-provider={call.provider.known ? call.provider.name : ''}
        title={call.provider.title}
        className="text-label text-muted-foreground"
      >
        {call.subtitle}
      </span>
      <RetrySign retry={call.retry} title={title} />
    </p>
  )
}
