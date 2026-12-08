/**
 * PROTOTYPE — what the Live Access concepts share: their marks, a verdict said at a glance, a way
 * said as a chain of chips, and a canvas mount for a Scene drawn without a lens.
 */

import { Contrast } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'

import { cn } from '@/lib/utils'

import type { Pins } from '../../canvas/pins'
import type { Scene } from '../../scene/types'

import { TOOLBAR_CLEARANCE } from '../../canvas/palette'
import { SceneCanvas } from '../../canvas/scene-canvas'
import { DataMark, OUTCOME_MARKS } from '../../data/marks'
import { arrange } from '../../scene/arrange'
import { gateOf, type Outcome, resourceOf, type Step, type Verdict, whoOf } from './facts'

export const MARKS: Record<Outcome, Parameters<typeof DataMark>[0]['mark']> = {
  ...OUTCOME_MARKS,
  partly: { glyph: Contrast, tone: 'warning', word: 'Partly' },
}

export const nameOf = (id: string) =>
  whoOf(id)?.name ?? gateOf(id)?.name ?? resourceOf(id)?.name ?? id

/** A verdict at a glance: its mark, its share or word; hollow and dashed when only estimated. */
export function VerdictChip({ verdict, className }: { verdict?: Verdict; className?: string }) {
  if (!verdict) return <span className="text-label text-muted-foreground">—</span>
  const estimated = verdict.certainty === 'estimated'
  const unknown = verdict.certainty === 'unknown'
  const outcome = unknown ? 'unknown' : verdict.outcome
  return (
    <span
      data-outcome={outcome}
      data-certainty={verdict.certainty}
      title={
        unknown
          ? verdict.why
          : estimated
            ? 'Estimated from the instance’s rules: it cannot view as this identity'
            : 'Answered by the instance, as this identity'
      }
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-label font-semibold',
        estimated ? 'border border-dashed border-current/50' : 'bg-muted',
        className,
      )}
    >
      <DataMark mark={MARKS[outcome]} className="h-3.5 w-3.5" />
      {verdict.share && !unknown ? <span className="tabular-nums">{verdict.share}</span> : null}
    </span>
  )
}

/** A way, as the graph draws it: each step a chip, joined by what its line says. */
export function WayChips({ steps }: { steps: readonly Step[] }) {
  if (steps.length === 0) return null
  return (
    <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-label" data-way>
      <li className="rounded-md bg-muted px-1.5 py-0.5 font-semibold text-foreground">
        {nameOf(steps[0]!.from)}
      </li>
      {steps.map((step) => (
        <li key={`${step.from}>${step.to}`} className="contents">
          <span className="text-muted-foreground">{step.says} →</span>
          <span className="rounded-md bg-muted px-1.5 py-0.5 font-semibold text-foreground">
            {nameOf(step.to)}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** The room the aside takes at the canvas's right, kept clear when framing. */
const ASIDE_ROOM = 344

/** A Scene on the canvas, with no lens: selection and spotlight in the caller's hands. */
export function ConceptCanvas({
  scene,
  domainId,
  selected,
  spotlight,
  onSelect,
  lens = 'access-concept',
  left = 0,
  top,
}: {
  scene: Scene
  domainId: string
  selected?: string
  spotlight?: readonly string[]
  onSelect: (id: string | undefined) => void
  lens?: string
  /** What stands over the canvas at its left, kept clear when framing. */
  left?: number
  /** The room kept clear above, when not the toolbar's. */
  top?: number
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const arrangement = useMemo(() => arrange(scene, { collapsed }), [collapsed, scene])
  const [pins, setPins] = useState<Pins>(new Map())
  return (
    <SceneCanvas
      key={scene.key}
      scene={scene}
      arrangement={arrangement}
      domainId={domainId}
      {...(selected ? { selected } : {})}
      {...(spotlight && spotlight.length > 0
        ? { spotlight, spotlightLinks: 'named' as const }
        : {})}
      insets={{ top: top ?? TOOLBAR_CLEARANCE, right: ASIDE_ROOM, bottom: 96, left }}
      pins={pins}
      onPlace={setPins}
      onSelect={onSelect}
      onRevealed={() => {}}
      onToggleGroup={(group) =>
        setCollapsed((before) => {
          const next = new Set(before)
          if (next.has(group)) next.delete(group)
          else next.add(group)
          return next
        })
      }
      onIsolate={() => {}}
      lens={lens}
      frameToken={scene.key}
    />
  )
}

/** A card over the canvas, at its right: what a selection says, and where it leads. */
export function Aside({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <aside
      data-testid={testId}
      className="absolute right-3 top-3 z-10 flex w-80 flex-col gap-3 rounded-xl border bg-background/95 p-4 shadow-lg backdrop-blur"
    >
      {children}
    </aside>
  )
}

export function AsideTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="min-w-0 truncate text-title font-semibold text-foreground">{children}</h3>
      {aside}
    </div>
  )
}

export function PivotButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="self-start rounded-md bg-primary px-2.5 py-1 text-label font-semibold text-primary-foreground hover:bg-primary/90"
    >
      {children}
    </button>
  )
}
