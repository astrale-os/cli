/**
 * PROTOTYPE — the Live Access concepts, side by side on the same fixture facts (`./facts.ts`),
 * opened with `#concept=paths|map|grid` on Live → Access (the router leaves the hash alone). Not
 * for merging: the owner picks one.
 */

import { useState } from 'react'

import { cn } from '@/lib/utils'

import type { Pivot } from './paths'

import { ConceptGrid } from './concept-grid'
import { ConceptMap } from './concept-map'
import { ConceptPaths } from './concept-paths'

export type Concept = 'paths' | 'map' | 'grid'

const CONCEPTS: { id: Concept; label: string }[] = [
  { id: 'paths', label: 'A · Paths' },
  { id: 'map', label: 'B · Map' },
  { id: 'grid', label: 'C · Grid' },
]

/**
 * What the prototype is asked for: the address's hash (`#concept=paths&pivot=who:grace`), which the
 * router leaves alone, else what this tab last asked.
 */
function asked(): URLSearchParams {
  const hash = window.location.hash.replace(/^#/, '')
  if (hash.includes('concept=')) {
    try {
      sessionStorage.setItem('studio.access-concepts', hash)
    } catch {}
    return new URLSearchParams(hash)
  }
  try {
    return new URLSearchParams(sessionStorage.getItem('studio.access-concepts') ?? '')
  } catch {
    return new URLSearchParams()
  }
}

/** The concept asked for, if any. */
export function conceptOf(): Concept | undefined {
  const concept = asked().get('concept')
  return CONCEPTS.some((each) => each.id === concept) ? (concept as Concept) : undefined
}

function initial(): { pivot: Pivot; selected?: string; as: string; rule?: string } {
  const params = asked()
  const [kind, ...id] = (params.get('pivot') ?? 'who:grace').split(':')
  const selected = params.get('sel') ?? undefined
  const rule = params.get('rule') ?? undefined
  return {
    pivot: { kind: kind as Pivot['kind'], id: id.join(':') },
    as: params.get('as') ?? 'grace',
    ...(selected ? { selected } : {}),
    ...(rule ? { rule } : {}),
  }
}

export function AccessConcepts({
  domainId,
  concept: first,
}: {
  domainId: string
  concept: Concept
}) {
  const [concept, setConcept] = useState(first)
  const [state, setState] = useState(initial)
  return (
    <div className="flex h-full flex-col" data-testid="access-concepts" data-concept={concept}>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b px-3">
        {CONCEPTS.map((each) => (
          <button
            key={each.id}
            type="button"
            data-concept-tab={each.id}
            aria-pressed={concept === each.id}
            onClick={() => setConcept(each.id)}
            className={cn(
              'rounded-md px-2.5 py-1 text-label font-semibold',
              concept === each.id
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:bg-muted',
            )}
          >
            {each.label}
          </button>
        ))}
        <span className="ml-auto text-meta font-medium text-muted-foreground">
          Prototype · fixture facts
        </span>
      </div>
      <div className="relative min-h-0 flex-1">
        {concept === 'paths' ? (
          <ConceptPaths
            domainId={domainId}
            pivot={state.pivot}
            {...(state.selected ? { selected: state.selected } : {})}
            onPivot={(pivot) => setState((before) => ({ ...before, pivot, selected: undefined }))}
            onSelect={(selected) =>
              setState((before) => ({
                ...before,
                ...(selected ? { selected } : { selected: undefined }),
              }))
            }
          />
        ) : concept === 'map' ? (
          <ConceptMap
            domainId={domainId}
            as={state.as}
            {...(state.rule ? { rule: state.rule } : {})}
            onAs={(as) => setState((before) => ({ ...before, as }))}
            onRule={(rule) =>
              setState((before) => ({ ...before, ...(rule ? { rule } : { rule: undefined }) }))
            }
          />
        ) : (
          <ConceptGrid
            domainId={domainId}
            {...(state.selected ? { selected: state.selected } : {})}
            onSelect={(selected) =>
              setState((before) => ({
                ...before,
                ...(selected ? { selected } : { selected: undefined }),
              }))
            }
          />
        )}
      </div>
    </div>
  )
}
