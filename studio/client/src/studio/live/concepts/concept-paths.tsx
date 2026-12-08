/** PROTOTYPE — Concept A, Paths: one graph around one pivot (`./paths.ts`). */

import { useMemo } from 'react'

import { closureOf, gateOf, resourceOf, whoOf } from './facts'
import { type Pivot, pathsScene, pivotOf, verdictsOf, wayOf } from './paths'
import {
  Aside,
  AsideTitle,
  ConceptCanvas,
  nameOf,
  PivotButton,
  VerdictChip,
  WayChips,
} from './shared'

export function ConceptPaths({
  domainId,
  pivot,
  selected,
  onPivot,
  onSelect,
}: {
  domainId: string
  pivot: Pivot
  selected?: string
  onPivot: (pivot: Pivot) => void
  onSelect: (id: string | undefined) => void
}) {
  const { scene, ways } = useMemo(() => pathsScene(pivot), [pivot])
  const lit = selected ? ways.get(selected) : undefined
  const target = selected ? pivotOf(selected) : undefined
  return (
    <div
      className="relative h-full"
      data-testid="concept-paths"
      data-pivot={`${pivot.kind}:${pivot.id}`}
    >
      <ConceptCanvas
        scene={scene}
        domainId={domainId}
        {...(selected ? { selected } : {})}
        {...(lit && lit.length > 0 ? { spotlight: lit } : {})}
        onSelect={onSelect}
      />
      <Aside testId="concept-paths-aside">
        <PivotSummary pivot={pivot} />
        {target && !(target.kind === pivot.kind && target.id === pivot.id) && (
          <div className="flex flex-col gap-2 border-t pt-3">
            <Why pivot={pivot} target={target} onPivot={onPivot} />
          </div>
        )}
      </Aside>
    </div>
  )
}

/** What the pivot is, in a line: whom the graph turns around. */
function PivotSummary({ pivot }: { pivot: Pivot }) {
  if (pivot.kind === 'who') {
    const who = whoOf(pivot.id)!
    const through = closureOf(pivot.id)
    return (
      <>
        <AsideTitle>{who.name}</AsideTitle>
        <p className="text-label text-muted-foreground">
          {who.kind === 'root'
            ? 'The instance’s root: every Method, every Node.'
            : through.length > 0
              ? `Acts through ${through.map(nameOf).join(', ')}.`
              : 'Acts as itself alone.'}
        </p>
      </>
    )
  }
  if (pivot.kind === 'resource') {
    const resource = resourceOf(pivot.id)!
    return (
      <>
        <AsideTitle>
          {resource.of ? `${resource.of}.` : ''}
          {resource.name}
        </AsideTitle>
        <p className="text-label text-muted-foreground">
          Who may {resource.kind === 'call' ? 'call it' : 'read it'}, and the way in.
        </p>
      </>
    )
  }
  const gate = gateOf(pivot.id)!
  return (
    <>
      <AsideTitle>{gate.name}</AsideTitle>
      <p className="text-label text-muted-foreground">{gate.says}: whom it admits, to what.</p>
    </>
  )
}

/** The way from the pivot to what is selected, or back, and the turn to it. */
function Why({
  pivot,
  target,
  onPivot,
}: {
  pivot: Pivot
  target: Pivot
  onPivot: (pivot: Pivot) => void
}) {
  const who = pivot.kind === 'who' ? pivot.id : target.kind === 'who' ? target.id : undefined
  const resource =
    pivot.kind === 'resource' ? pivot.id : target.kind === 'resource' ? target.id : undefined
  if (who && resource) {
    return (
      <>
        <AsideTitle>
          {nameOf(who)} → {nameOf(resource)}
        </AsideTitle>
        <ul className="flex flex-col gap-2.5" data-testid="concept-why">
          {verdictsOf(who, resource).map((verdict) => {
            const way = wayOf(who, resource, verdict)
            return (
              <li key={verdict.op} className="flex flex-col gap-1" data-op={verdict.op}>
                <div className="flex items-center gap-2">
                  <VerdictChip verdict={verdict} />
                  <span className="text-label font-semibold text-foreground">{verdict.op}</span>
                </div>
                {way.length > 0 ? (
                  <WayChips steps={way} />
                ) : (
                  <p className="text-label font-medium text-muted-foreground">
                    {verdict.why ?? 'No way in'}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
        {pivot.kind === 'who' ? (
          <PivotButton onClick={() => onPivot({ kind: 'resource', id: resource })}>
            Who else may?
          </PivotButton>
        ) : (
          <PivotButton onClick={() => onPivot({ kind: 'who', id: who })}>
            All {nameOf(who)} may do
          </PivotButton>
        )}
      </>
    )
  }
  return (
    <>
      <AsideTitle>{nameOf(target.id)}</AsideTitle>
      <PivotButton onClick={() => onPivot(target)}>
        {target.kind === 'gate' ? 'Whom it admits' : 'Turn the graph around it'}
      </PivotButton>
    </>
  )
}
