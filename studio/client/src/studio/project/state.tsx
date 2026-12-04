/**
 * A state in a word or two, as the Project panel and the dependency surfaces say it: a dot in its
 * tone, then its words. Kept apart from the panel so a level loaded first can say one too.
 */

import type { ComponentProps } from 'react'

import { cn } from '@/lib/utils'

/** A state in a word or two: a dot in its tone, then its words. */
export function State({
  tone,
  children,
  className,
  ...rest
}: Omit<ComponentProps<'span'>, 'children'> & {
  /** `muted` where nothing is wrong in a Domain: a session's cause, a run under way */
  tone: 'warning' | 'muted'
  children: string
}) {
  return (
    <span
      {...rest}
      data-tone={tone}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 text-[12px]',
        tone === 'warning' ? 'text-warning' : 'text-muted-foreground',
        className,
      )}
    >
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{children}</span>
    </span>
  )
}
