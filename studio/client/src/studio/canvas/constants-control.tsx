/**
 * The Structure canvas's Constants toggle: on, the canvas draws what the Domain ships with its
 * Schema — its constants, by Class — instead of its Classes and relationships. Beside the
 * Domains button, worn alike: its glyph, its word, its count.
 */

import { Diamond } from 'lucide-react'

import { cn } from '@/lib/utils'

import { CanvasToolbar } from './toolbar'

export function ConstantsControl({
  count,
  on,
  onChange,
}: {
  count: number
  on: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <CanvasToolbar>
      <button
        type="button"
        aria-pressed={on}
        aria-label={on ? 'Constants, shown' : 'Constants'}
        title={
          on ? 'Back to the Classes' : 'Show the Nodes and Edges the Domain ships with its Schema'
        }
        data-testid="constants-control"
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-label font-medium transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5',
          on
            ? 'bg-schema-core/12 text-schema-core'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
        onClick={() => onChange(!on)}
      >
        <Diamond />
        Constants
        <span className="text-meta tabular-nums opacity-80">{count}</span>
      </button>
    </CanvasToolbar>
  )
}
