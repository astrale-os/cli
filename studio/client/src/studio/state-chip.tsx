/**
 * A state (`./states`) where it stands: its glyph and its few words, quiet unless something is
 * wrong; its hint, if it has one, opens on hover or focus.
 */
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import type { State } from './states'

export function StateChip({
  state,
  className,
  ...rest
}: { state: State; className?: string } & Record<`data-${string}`, string | undefined>) {
  const { glyph: Glyph, label, hint, tone } = state
  const chip = (
    <span
      data-state-chip={label}
      {...rest}
      {...(hint === undefined ? {} : { tabIndex: 0, 'aria-label': `${label}. ${hint}` })}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-sm text-[12.5px] leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        tone === 'warning' ? 'font-medium text-warning' : 'text-muted-foreground',
        hint !== undefined && 'cursor-help',
        className,
      )}
    >
      <Glyph aria-hidden className="size-3.5 flex-none" />
      <span className="truncate">{label}</span>
    </span>
  )
  if (hint === undefined) return chip
  return (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent side="top" className="px-2.5 py-1.5 text-[12px] leading-relaxed">
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}
