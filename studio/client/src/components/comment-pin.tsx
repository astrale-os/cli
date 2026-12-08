import { cn } from '@/lib/utils'

/**
 * A tiny pin/badge that marks an element as having comment threads.
 * Sits at an element corner. Clicking opens the thread popover.
 *
 *  - open      → primary filled (there are unresolved threads)
 *  - orphaned  → destructive ring (the anchor ref no longer resolves)
 *
 * Without `onClick` it renders as a span: callers that wrap it in their own
 * trigger would otherwise nest a button inside a button, which browsers split
 * apart — and the click stopped reaching the trigger.
 */
export function CommentPin({
  count,
  orphaned,
  onClick,
  className,
}: {
  count: number
  orphaned?: boolean
  onClick?: (e: React.MouseEvent) => void
  className?: string
}) {
  const label = `${count} ${count === 1 ? 'thread' : 'threads'}${orphaned ? ' · orphaned' : ''}`
  const classes = cn(
    'inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-meta font-semibold leading-none tabular-nums shadow-sm transition-colors',
    'ring-1 ring-inset cursor-pointer select-none',
    'bg-primary text-primary-foreground ring-primary/40 hover:bg-primary/90',
    orphaned && 'ring-2 ring-destructive text-destructive bg-destructive/15',
    className,
  )
  if (!onClick) {
    return (
      <span title={label} className={classes}>
        {count}
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick(e)
      }}
      title={label}
      className={classes}
    >
      {count}
    </button>
  )
}
