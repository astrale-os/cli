/**
 * PROTOTYPE — Concept C, Grid: who × what, at a glance. Rows are the identities worth asking about
 * (those that sign in, then the groups and Roles, estimated); columns are the Data — each Class's
 * read, update, delete — then the Calls, apart. A cell is a verdict. Picking a cell, a row, a column
 * or a Policy draws its paths below, on the Paths canvas (`./paths.ts`).
 */

import { useMemo } from 'react'

import { cn } from '@/lib/utils'

import type { Scene } from '../../scene/types'

import { GLYPHS } from '../../canvas/glyphs'
import { OP_GLYPHS } from '../../rules/rule-mark'
import {
  GATES,
  gateOf,
  type Op,
  reaches,
  RESOURCES,
  resourceOf,
  type Verdict,
  verdictOf,
  WHO,
  type Who,
} from './facts'
import { cellScene, opsOf, type Pivot, pathsScene, wayOf } from './paths'
import { ConceptCanvas, nameOf, PivotButton, VerdictChip, WayChips } from './shared'

type Pick =
  | { kind: 'cell'; who: string; resource: string; op: Op }
  | { kind: 'who'; id: string }
  | { kind: 'resource'; id: string }
  | { kind: 'gate'; id: string }

/** A selection, as the address says it: `grace|Ticket|read`, `who:grace`, `gate:p.hasRole.agent`. */
function pickOf(selected: string | undefined): Pick | undefined {
  if (!selected) return undefined
  const cell = selected.split('|')
  if (cell.length === 3)
    return { kind: 'cell', who: cell[0]!, resource: cell[1]!, op: cell[2] as Op }
  const [kind, ...rest] = selected.split(':')
  const id = rest.join(':')
  if (kind === 'who' || kind === 'resource' || kind === 'gate') return { kind, id }
  return undefined
}

const COLUMNS = RESOURCES.flatMap((resource) => opsOf(resource.id).map((op) => ({ resource, op })))
const DATA = COLUMNS.filter(({ resource }) => resource.kind === 'data')
const CALLS = COLUMNS.filter(({ resource }) => resource.kind === 'call')

export function ConceptGrid({
  domainId,
  selected,
  onSelect,
}: {
  domainId: string
  selected?: string
  onSelect: (id: string | undefined) => void
}) {
  const pick = pickOf(selected)
  const lit = (who: Who, resource: string, op: Op, verdict: Verdict | undefined): boolean => {
    if (!pick) return true
    if (pick.kind === 'cell')
      return pick.who === who.id && pick.resource === resource && pick.op === op
    if (pick.kind === 'who') return pick.id === who.id
    if (pick.kind === 'resource') return pick.id === resource
    return verdict?.gate === pick.id && reaches(verdict)
  }
  const people = WHO.filter((who) => who.signsIn)
  const others = WHO.filter((who) => !who.signsIn)
  const row = (who: Who) => (
    <tr key={who.id} data-grid-row={who.id}>
      <th scope="row" className="sticky left-0 z-[1] bg-background pr-3 text-left">
        <button
          type="button"
          onClick={() => onSelect(`who:${who.id}`)}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2 py-1 text-body font-semibold',
            pick?.kind === 'who' && pick.id === who.id
              ? 'bg-foreground text-background'
              : 'text-foreground hover:bg-muted',
          )}
        >
          <WhoGlyph who={who} />
          <span className="truncate">{who.name}</span>
        </button>
      </th>
      {COLUMNS.map(({ resource, op }, index) => {
        const verdict = verdictOf(who.id, resource.id, op)
        const on = lit(who, resource.id, op, verdict)
        const first = index === DATA.length || (resource.kind === 'data' && op === 'read')
        return (
          <td
            key={`${resource.id}#${op}`}
            className={cn('px-0.5 py-0.5 text-center', first && 'border-l')}
          >
            <button
              type="button"
              data-cell={`${who.id}|${resource.id}|${op}`}
              onClick={() => onSelect(`${who.id}|${resource.id}|${op}`)}
              className={cn(
                'inline-flex min-h-7 min-w-14 items-center justify-center rounded-md transition-opacity',
                on ? 'opacity-100' : 'opacity-25',
                pick?.kind === 'cell' && on && 'ring-2 ring-primary ring-offset-1',
                pick?.kind === 'gate' && on && 'bg-success/10 ring-1 ring-success/50',
              )}
            >
              <VerdictChip verdict={verdict} />
            </button>
          </td>
        )
      })}
    </tr>
  )
  return (
    <div className="flex h-full flex-col" data-testid="concept-grid">
      <div className="min-h-0 shrink-0 overflow-auto px-4 pb-3 pt-4">
        <table className="border-separate border-spacing-0">
          <thead>
            <tr>
              <th />
              <th
                colSpan={DATA.length}
                className="rounded-t-lg border-l bg-sky-500/10 px-2 py-1 text-left text-label font-semibold text-sky-700 dark:text-sky-300"
              >
                Data
              </th>
              <th
                colSpan={CALLS.length}
                className="rounded-t-lg border-l bg-violet-500/10 px-2 py-1 text-left text-label font-semibold text-violet-700 dark:text-violet-300"
              >
                Calls
              </th>
            </tr>
            <tr>
              <th />
              {RESOURCES.map((resource) => (
                <th
                  key={resource.id}
                  colSpan={opsOf(resource.id).length}
                  className="border-l px-1 pt-2 text-center"
                >
                  <button
                    type="button"
                    onClick={() => onSelect(`resource:${resource.id}`)}
                    className={cn(
                      'rounded-md px-2 py-0.5 text-body font-semibold',
                      pick?.kind === 'resource' && pick.id === resource.id
                        ? 'bg-foreground text-background'
                        : 'text-foreground hover:bg-muted',
                    )}
                  >
                    {resource.name}
                  </button>
                </th>
              ))}
            </tr>
            <tr>
              <th />
              {COLUMNS.map(({ resource, op }, index) => {
                const Glyph = OP_GLYPHS[op]
                const first = index === DATA.length || (resource.kind === 'data' && op === 'read')
                return (
                  <th
                    key={`${resource.id}#${op}`}
                    className={cn('pb-1 text-center', first && 'border-l')}
                    title={op}
                  >
                    {resource.kind === 'data' ? (
                      <span className="inline-flex items-center gap-1 text-meta font-semibold text-muted-foreground">
                        <Glyph className="h-3.5 w-3.5" />
                        {op}
                      </span>
                    ) : (
                      <span className="text-meta font-semibold text-muted-foreground">
                        {resource.of}
                      </span>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {people.map(row)}
            <tr>
              <td
                colSpan={COLUMNS.length + 1}
                className="px-2 pb-1 pt-3 text-meta font-semibold text-muted-foreground"
              >
                Groups and Roles · estimated
              </td>
            </tr>
            {others.map(row)}
          </tbody>
        </table>
        <Policies pick={pick} onSelect={onSelect} />
      </div>
      <Stage domainId={domainId} pick={pick} onSelect={onSelect} />
    </div>
  )
}

function WhoGlyph({ who }: { who: Who }) {
  const Glyph = GLYPHS[who.kind === 'role' ? 'role' : 'identity']
  return (
    <Glyph
      className={cn('h-4 w-4 shrink-0', who.signsIn ? 'text-amber-600 dark:text-amber-400' : '')}
    />
  )
}

const GATE_GLYPH = { policy: 'policy', grant: 'grant', open: 'true', domain: 'false' } as const

/** The Policies and grants, each a chip: picked, the grid lights the cells it decides. */
function Policies({
  pick,
  onSelect,
}: {
  pick: Pick | undefined
  onSelect: (id: string | undefined) => void
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5" data-testid="concept-grid-gates">
      <span className="mr-1 text-label font-semibold text-muted-foreground">Who passes</span>
      {GATES.filter((gate) => gate.id !== 'g.root').map((gate) => {
        const Glyph = GLYPHS[GATE_GLYPH[gate.kind]]
        const on = pick?.kind === 'gate' && pick.id === gate.id
        return (
          <button
            key={gate.id}
            type="button"
            data-gate={gate.id}
            onClick={() => onSelect(on ? undefined : `gate:${gate.id}`)}
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-label font-semibold',
              on ? 'border-foreground bg-foreground text-background' : 'hover:bg-muted',
            )}
            title={gate.says}
          >
            <Glyph className="h-3.5 w-3.5" />
            {gate.name}
          </button>
        )
      })}
    </div>
  )
}

/** What a pick draws: a cell, its one way or why not; a row, a column or a Policy, its paths. */
function sceneOf(pick: Pick | undefined): Scene | undefined {
  if (!pick) return undefined
  if (pick.kind === 'cell') return cellScene(pick.who, pick.resource, pick.op)
  const pivot: Pivot = pick
  return pathsScene(pivot).scene
}

/** The paths of what is picked, drawn below the grid on the Paths canvas. */
function Stage({
  domainId,
  pick,
  onSelect,
}: {
  domainId: string
  pick: Pick | undefined
  onSelect: (id: string | undefined) => void
}) {
  const key = !pick
    ? undefined
    : pick.kind === 'cell'
      ? `${pick.who}|${pick.resource}|${pick.op}`
      : `${pick.kind}:${pick.id}`
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the pick is new each render; its key is not
  const scene = useMemo(() => sceneOf(pick), [key])
  if (!pick || !scene) return null
  const verdict = pick.kind === 'cell' ? verdictOf(pick.who, pick.resource, pick.op) : undefined
  const way = pick.kind === 'cell' && verdict ? wayOf(pick.who, pick.resource, verdict) : []
  return (
    <div className="relative min-h-0 flex-1 border-t" data-testid="concept-grid-stage">
      <ConceptCanvas
        scene={scene}
        domainId={domainId}
        top={12}
        onSelect={(id) => {
          if (id?.startsWith('who.')) onSelect(`who:${id.slice(4)}`)
          else if (id?.startsWith('res.')) onSelect(`resource:${id.slice(4)}`)
          else if (id?.startsWith('gate.')) onSelect(`gate:${id.slice(5)}`)
        }}
      />
      <div className="absolute right-3 top-3 z-10 flex w-80 flex-col gap-2 rounded-xl border bg-background/95 p-4 shadow-lg backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 truncate text-title font-semibold text-foreground">
            {pick.kind === 'cell'
              ? `${nameOf(pick.who)} → ${resourceOf(pick.resource)?.name}`
              : pick.kind === 'gate'
                ? gateOf(pick.id)?.name
                : nameOf(pick.id)}
          </h3>
          {verdict && pick.kind === 'cell' && (
            <span className="flex shrink-0 items-center gap-1.5">
              <span className="text-label font-semibold text-muted-foreground">{pick.op}</span>
              <VerdictChip verdict={verdict} />
            </span>
          )}
        </div>
        {pick.kind === 'cell' &&
          (way.length > 0 ? (
            <WayChips steps={way} />
          ) : (
            <p className="text-label font-medium text-muted-foreground">
              {verdict?.why ?? 'No way in'}
            </p>
          ))}
        {pick.kind === 'gate' && (
          <p className="text-label font-medium text-muted-foreground">{gateOf(pick.id)?.says}</p>
        )}
        {pick.kind === 'cell' && verdict?.gate && verdict.gate !== 'g.root' && (
          <PivotButton onClick={() => onSelect(`gate:${verdict.gate}`)}>
            Who else passes {gateOf(verdict.gate)?.name}?
          </PivotButton>
        )}
        {(pick.kind === 'who' || pick.kind === 'resource') && <Tally pick={pick} />}
      </div>
    </div>
  )
}

/** A row's or a column's verdicts, counted by outcome: how much is answered, and how surely. */
function Tally({ pick }: { pick: { kind: 'who' | 'resource'; id: string } }) {
  const verdicts =
    pick.kind === 'who'
      ? COLUMNS.flatMap(({ resource, op }) => verdictOf(pick.id, resource.id, op) ?? [])
      : WHO.flatMap((who) => opsOf(pick.id).flatMap((op) => verdictOf(who.id, pick.id, op) ?? []))
  const counts = [
    { key: 'may', test: (verdict: Verdict) => reaches(verdict) && verdict.certainty === 'exact' },
    {
      key: 'may, estimated',
      test: (verdict: Verdict) => reaches(verdict) && verdict.certainty === 'estimated',
    },
    {
      key: 'can’t',
      test: (verdict: Verdict) => verdict.outcome === 'refused',
    },
    { key: 'can’t tell', test: (verdict: Verdict) => verdict.certainty === 'unknown' },
  ]
    .map(({ key, test }) => ({ key, items: verdicts.filter(test) }))
    .filter(({ items }) => items.length > 0)
  return (
    <ul className="flex flex-col gap-1.5" data-testid="concept-grid-tally">
      {counts.map(({ key, items }) => (
        <li key={key} className="flex items-center gap-2">
          <VerdictChip verdict={items[0]} />
          <span className="text-label font-semibold text-foreground tabular-nums">
            {items.length}
          </span>
          <span className="text-label text-muted-foreground">{key}</span>
        </li>
      ))}
    </ul>
  )
}
