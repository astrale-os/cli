/** PROTOTYPE — Concept B, Map: the Schema's rules, seen as one identity (`./map.ts`). */

import { useMemo } from 'react'

import { cn } from '@/lib/utils'

import { RuleMark } from '../../rules/rule-mark'
import { gateOf, reaches, RESOURCES, resourceOf, WHO, type Who, whoOf } from './facts'
import { mapScene, passes, ruleOf, rulesOf } from './map'
import { verdictsOf, wayOf } from './paths'
import { Aside, AsideTitle, ConceptCanvas, VerdictChip, WayChips } from './shared'

const RAIL = 264

export function ConceptMap({
  domainId,
  as,
  rule: ruleId,
  onAs,
  onRule,
}: {
  domainId: string
  as: string
  rule?: string
  onAs: (as: string) => void
  onRule: (rule: string | undefined) => void
}) {
  const { scene, lights } = useMemo(() => mapScene(as), [as])
  const rule = ruleId ? ruleOf(ruleId) : undefined
  const lit = rule ? lights.get(rule.id) : undefined
  return (
    <div className="relative h-full" data-testid="concept-map" data-as={as}>
      <ConceptCanvas
        scene={scene}
        domainId={domainId}
        left={RAIL + 12}
        {...(rule ? { selected: rule.id } : {})}
        {...(lit ? { spotlight: lit } : {})}
        onSelect={(id) => {
          if (!id) return onRule(undefined)
          const picked = ruleOf(id)
          if (picked) return onRule(picked.id)
          const resource = id.startsWith('res.') ? resourceOf(id.slice(4)) : undefined
          onRule(resource ? rulesOf(resource)[0]?.id : undefined)
        }}
      />
      <ViewAs as={as} rule={rule?.id} onAs={onAs} />
      <Aside testId="concept-map-aside">
        {rule ? <RuleSummary as={as} ruleId={rule.id} /> : <AsSummary as={as} onRule={onRule} />}
      </Aside>
    </div>
  )
}

/**
 * Whom the map is seen as, picked from the identities worth viewing as: those that sign in, whose
 * verdicts the instance answers; then the groups and Roles, whose verdicts Studio estimates. With a
 * rule selected, each says whether it passes that rule.
 */
function ViewAs({
  as,
  rule: ruleId,
  onAs,
}: {
  as: string
  rule: string | undefined
  onAs: (as: string) => void
}) {
  const rule = ruleId ? ruleOf(ruleId) : undefined
  const people = WHO.filter((who) => who.signsIn)
  const others = WHO.filter((who) => !who.signsIn)
  const row = (who: Who) => {
    const verdict = rule ? passes(who.id, rule) : undefined
    const passed = rule && verdict && reaches(verdict) && verdict.gate === rule.gate
    const data = RESOURCES.filter((each) => each.kind === 'data')
    const calls = RESOURCES.filter((each) => each.kind === 'call')
    const reached = (list: typeof RESOURCES) =>
      list.filter((each) => verdictsOf(who.id, each.id).some(reaches)).length
    return (
      <li key={who.id}>
        <button
          type="button"
          data-as-row={who.id}
          aria-pressed={who.id === as}
          onClick={() => onAs(who.id)}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left',
            who.id === as ? 'bg-foreground text-background' : 'hover:bg-muted',
          )}
        >
          <span className="min-w-0 flex-1 truncate text-body font-semibold">{who.name}</span>
          {rule ? (
            passed ? (
              <VerdictChip verdict={verdict} className={who.id === as ? 'text-foreground' : ''} />
            ) : (
              <span className="text-label font-semibold opacity-50">—</span>
            )
          ) : (
            <span className="flex items-center gap-1 text-label font-semibold tabular-nums">
              <span
                className={cn(
                  'rounded px-1',
                  who.id === as
                    ? 'bg-background/20 text-background'
                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
                )}
              >
                {reached(data)}/{data.length}
              </span>
              <span
                className={cn(
                  'rounded px-1',
                  who.id === as
                    ? 'bg-background/20 text-background'
                    : 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
                )}
              >
                {reached(calls)}/{calls.length}
              </span>
            </span>
          )}
        </button>
      </li>
    )
  }
  return (
    <div
      data-testid="concept-view-as"
      className="absolute left-3 top-3 z-10 flex flex-col gap-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur"
      style={{ width: RAIL }}
    >
      <div className="flex items-baseline justify-between px-2">
        <span className="text-label font-semibold text-muted-foreground">View as</span>
        {!rule && (
          <span className="flex gap-1 text-meta font-semibold">
            <span className="text-sky-700 dark:text-sky-300">Data</span>
            <span className="text-violet-700 dark:text-violet-300">Calls</span>
          </span>
        )}
      </div>
      <ul className="flex flex-col">{people.map(row)}</ul>
      <div className="border-t px-2 pt-2 text-meta font-semibold text-muted-foreground">
        Groups and Roles · estimated
      </div>
      <ul className="flex flex-col">{others.map(row)}</ul>
    </div>
  )
}

/** The identity at a glance: what it reaches, and the Policies and grants that let it. */
function AsSummary({ as, onRule }: { as: string; onRule: (rule: string) => void }) {
  const who = whoOf(as)!
  const matched = RESOURCES.flatMap((resource) =>
    verdictsOf(as, resource.id)
      .filter((verdict) => reaches(verdict) && verdict.gate && verdict.gate !== 'g.root')
      .map((verdict) => ({ resource, verdict })),
  )
  const gates = [...new Set(matched.map(({ verdict }) => verdict.gate!))]
  return (
    <>
      <AsideTitle>{who.name}</AsideTitle>
      {gates.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {gates.map((gate) => {
            const first = matched.find(({ verdict }) => verdict.gate === gate)!
            const rule = rulesOf(first.resource).find(
              (each) => each.gate === gate && each.op === first.verdict.op,
            )
            return (
              <li key={gate}>
                <button
                  type="button"
                  onClick={() => rule && onRule(rule.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-md bg-muted px-2 py-1 text-left hover:bg-muted/70"
                >
                  <span className="text-label font-semibold text-foreground">
                    {gateOf(gate)?.name}
                  </span>
                  <span className="text-label text-muted-foreground">
                    {matched
                      .filter(({ verdict }) => verdict.gate === gate)
                      .map(({ resource, verdict }) => `${verdict.op} ${resource.name}`)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-label font-medium text-muted-foreground">
          {who.kind === 'root' ? 'Passes before any rule' : 'Matches no Policy'}
        </p>
      )}
    </>
  )
}

/** A rule: what it says, and the selected identity's way through it, or why not. */
function RuleSummary({ as, ruleId }: { as: string; ruleId: string }) {
  const rule = ruleOf(ruleId)!
  const resource = resourceOf(rule.resource)!
  const gate = rule.gate ? gateOf(rule.gate) : undefined
  const verdict = passes(as, rule)
  const passed = verdict && reaches(verdict) && verdict.gate === rule.gate
  const way = passed ? wayOf(as, rule.resource, verdict) : []
  const count = WHO.filter((who) => {
    const each = passes(who.id, rule)
    return each && reaches(each) && each.gate === rule.gate
  }).length
  return (
    <>
      <AsideTitle aside={passed ? <VerdictChip verdict={verdict} /> : undefined}>
        {resource.of ? `${resource.of}.` : ''}
        {resource.name} · {rule.op}
      </AsideTitle>
      <div className="flex items-center gap-2">
        <RuleMark
          mark={{
            op: rule.op,
            admits: gate
              ? gate.kind === 'policy'
                ? 'policy'
                : gate.kind === 'grant'
                  ? 'holders'
                  : gate.kind === 'open'
                    ? 'open'
                    : 'closed'
              : 'closed',
          }}
        />
        <span className="text-body font-semibold text-foreground">
          {gate ? gate.says : 'Root and its Domain only'}
        </span>
      </div>
      {passed && way.length > 0 ? (
        <WayChips steps={way} />
      ) : (
        <p className="text-label font-medium text-muted-foreground">
          {whoOf(as)?.name} {passed ? 'passes' : 'doesn’t pass'}
        </p>
      )}
      <p className="text-label font-semibold text-muted-foreground" data-testid="concept-map-count">
        {count} of {WHO.length} pass
      </p>
    </>
  )
}
