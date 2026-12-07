/**
 * The Structure canvas's Constants button: it shows or hides the module that holds what the
 * Domain ships with its Schema, its constants by Class. Beside the Domains button, worn alike:
 * its glyph, its word, its count.
 */

import { Diamond } from 'lucide-react'

import { cn } from '@/lib/utils'

import { CanvasToolbar } from './toolbar'

export function ConstantsControl({
  count,
  shown,
  onChange,
}: {
  count: number
  shown: boolean
  onChange: (shown: boolean) => void
}) {
  return (
    <CanvasToolbar>
      <button
        type="button"
        aria-pressed={shown}
        aria-label="Constants"
        title={shown ? 'Hide the constants' : 'Show the constants'}
        data-testid="constants-control"
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-label font-medium transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5',
          shown
            ? 'bg-schema-core/12 text-schema-core'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
        onClick={() => onChange(!shown)}
      >
        <Diamond />
        Constants
        <span className="text-meta tabular-nums opacity-80">{count}</span>
      </button>
    </CanvasToolbar>
  )
}
