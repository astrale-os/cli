import type { ReactNode } from 'react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** The canvas's single toolbar: one bar, one idiom for every canvas toggle. */
export function CanvasToolbar({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg border bg-card p-0.5 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
      {children}
    </div>
  )
}

/**
 * A reading-mode switch: the glyph IS the control, and a tooltip spells out what
 * turning it on changes. These toggles never leave the bar, so their meaning is
 * learned once — a permanent word next to each one only crowds the canvas.
 * `hint` must say what you get, not repeat the name.
 */
export function CanvasIconToggle({
  icon,
  label,
  hint,
  pressed,
  onClick,
}: {
  icon: ReactNode
  label: string
  hint: string
  pressed: boolean
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className={cn(
            'inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5',
            pressed
              ? 'bg-primary/10 text-primary'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          {icon}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        <span className="ml-1.5 text-muted-foreground">{hint}</span>
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * A worded switch for a mode of the canvas: its glyph, its word and how many it holds, worn in
 * the mode's own hue while on (`onClass`). Beside the lens's other controls, one idiom for all.
 */
export function CanvasModeToggle({
  icon,
  label,
  count,
  pressed,
  title,
  onClass,
  testId,
  onClick,
}: {
  icon: ReactNode
  label: string
  count: number | string
  pressed: boolean
  title: string
  onClass: string
  testId: string
  onClick: () => void
}) {
  return (
    <CanvasToolbar>
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={label}
        title={title}
        data-testid={testId}
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-label font-medium transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5',
          pressed ? onClass : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
        onClick={onClick}
      >
        {icon}
        {label}
        <span className="text-meta tabular-nums opacity-80">{count}</span>
      </button>
    </CanvasToolbar>
  )
}
