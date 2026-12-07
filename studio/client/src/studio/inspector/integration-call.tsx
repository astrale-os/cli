/**
 * An Integration, and a call to one, as a panel draws it: the contract in bold, the operation, the
 * Provider quieter after them — or `provider unknown`, outlined — and at most one small mark of
 * what another attempt may do. The words and the marks are those of `schema/integrations`, which
 * the canvas and the Index read too.
 */
import { cn } from '@/lib/utils'

import { GLYPHS } from '../canvas/glyphs'
import { TONE_COLOR } from '../canvas/tones'
import {
  callWords,
  type IntegrationCall,
  type ProviderWords,
  RETRY_MARKS,
  type RetrySafety,
} from '../schema/integrations'
import { CallableName } from './parts'

/** What backs an Integration, as a chip: its declared name, or `provider unknown`, outlined. */
export function ProviderChip({ provider }: { provider: ProviderWords }) {
  return (
    <span
      data-provider={provider.known ? provider.name : ''}
      title={provider.title}
      className={cn(
        'inline-block rounded-[4px] align-baseline text-label font-medium whitespace-nowrap text-muted-foreground',
        provider.known
          ? 'bg-muted px-1.5 leading-4'
          : 'border border-dashed border-current px-[5px] leading-[14px]',
      )}
    >
      {provider.name}
    </span>
  )
}

/**
 * What another attempt of an operation may do, as one small mark in its hue: none for a safe one.
 * Said in full on hover.
 */
export function RetrySign({ retry, title }: { retry: RetrySafety; title: string }) {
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
