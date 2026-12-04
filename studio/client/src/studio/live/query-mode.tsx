/**
 * How Live's Query tab reads the instance: as a graph of the Domain's Queries, or through the
 * Finder. The switch has no row of its own: each mode's bar ends with it (`QueryModeSlot`).
 */

import { Columns3, Waypoints } from 'lucide-react'
import { createContext, type ReactNode, useContext } from 'react'

import { cn } from '@/lib/utils'

export type QueryMode = 'graph' | 'finder'

const MODES = [
  { value: 'graph', label: 'Graph', icon: Waypoints },
  { value: 'finder', label: 'Finder', icon: Columns3 },
] as const

export function QueryModeSwitch({
  mode,
  onChoose,
}: {
  mode: QueryMode
  onChoose: (mode: QueryMode) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="How Query reads the instance"
      className="inline-flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5"
    >
      {MODES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={mode === value}
          data-live-mode={value}
          onClick={() => onChoose(value)}
          className={cn(
            'inline-flex h-6 items-center gap-1.5 rounded px-2 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            mode === value
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  )
}

const Slot = createContext<ReactNode>(null)

/** Hands the switch to whichever bar the mode draws. */
export const QueryModeProvider = Slot.Provider

/** Where a mode's bar ends: the switch, when the Query tab put one there. */
export function QueryModeSlot() {
  const slot = useContext(Slot)
  if (!slot) return null
  return (
    <>
      <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
      {slot}
    </>
  )
}
