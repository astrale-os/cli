/**
 * PROTOTYPE — Concept B, Map: the Schema as the Rules lens draws it — each Class with its rules as
 * rows, each Method a card of its own — seen as one identity. The map stays put while the identity
 * changes: what it may do lights up (rows it passes, badges of what it reaches), the rest dims, and
 * a line from the identity to each thing it reaches says the pattern that let it in.
 */

import type { RuleAdmission, Scene, SceneLink, SceneNode, SceneRule } from '../../scene/types'

import {
  closureOf,
  gateOf,
  type Op,
  reaches,
  RESOURCES,
  type Resource,
  STEPS,
  type Verdict,
  whoOf,
} from './facts'
import { opsOf, verdictBadge, verdictsOf, wayOf } from './paths'

/** One rule a card reads: a gate that opens an operation on it, or the Kernel's own default. */
export interface MapRule {
  id: string
  resource: string
  op: Op
  /** The gate; none for an operation no rule opens. */
  gate?: string
}

export const RULE_ID = (resource: string, op: Op, gate?: string) =>
  `rule.${resource}#${op}${gate ? `#${gate}` : ''}`

/** Every rule of the map: each gate that opens an operation, else the Kernel's default. */
export function rulesOf(resource: Resource): MapRule[] {
  return opsOf(resource.id).flatMap((op) => {
    const gates = STEPS.filter(
      (step) =>
        step.kind === 'opens' &&
        step.to === resource.id &&
        step.from !== 'g.root' &&
        (step.op === op || (step.op === undefined && op === 'read')),
    ).map((step) => step.from)
    return gates.length > 0
      ? gates.map((gate) => ({
          id: RULE_ID(resource.id, op, gate),
          resource: resource.id,
          op,
          gate,
        }))
      : [{ id: RULE_ID(resource.id, op), resource: resource.id, op }]
  })
}

export const ruleOf = (id: string): MapRule | undefined =>
  RESOURCES.flatMap(rulesOf).find((rule) => rule.id === id || rule.id.startsWith(`${id}#`))

/** Whether `who` passes a rule: its verdict on the rule's operation names the rule's gate. */
export function passes(who: string, rule: MapRule): Verdict | undefined {
  const verdict = verdictsOf(who, rule.resource).find((each) => each.op === rule.op)
  if (!verdict) return undefined
  if (!rule.gate) return verdict
  return verdict.gate === rule.gate || !reaches(verdict) ? verdict : undefined
}

const ADMITS: Record<string, RuleAdmission> = {
  policy: 'policy',
  grant: 'holders',
  open: 'open',
  domain: 'closed',
}

function ruleRow(rule: MapRule, who: string): SceneRule {
  const gate = rule.gate ? gateOf(rule.gate) : undefined
  const verdict = passes(who, rule)
  const lit = verdict !== undefined && reaches(verdict) && verdict.gate === rule.gate
  return {
    id: rule.id,
    tone: 'who',
    op: rule.op,
    marks: [{ op: rule.op, admits: gate ? ADMITS[gate.kind]! : 'closed', unwritten: !gate }],
    label: rule.op,
    text: gate
      ? gate.kind === 'grant'
        ? `${gate.says.split(' holds')[0]} holds it`
        : gate.says
      : 'Root and its Domain only',
    title: gate ? `${gate.name}: ${gate.says}` : 'No rule opens it: the Kernel’s default',
    ...(gate ? {} : { unwritten: true }),
    emphasis: lit ? 'lit' : 'dim',
  }
}

/** What the line from the identity says: the pattern that let it in. */
function patternOf(who: string, verdict: Verdict): string {
  if (verdict.gate === 'g.root') return 'root'
  const gate = verdict.gate ? gateOf(verdict.gate) : undefined
  if (gate?.kind === 'open') return 'anyone'
  const way = wayOf(who, verdict.resource, verdict)
  const matched = way.find((step) => step.kind === 'matches')
  if (matched) return matched.says
  const holder = way.find((step) => step.kind === 'holds')
  return holder ? `as ${whoOf(holder.from)?.name ?? holder.from}` : verdict.op
}

export const AS_ID = 'as'
const RES = (id: string) => `res.${id}`

/** The map seen as `who`, and what each rule row lights when selected: the line it let in. */
export function mapScene(who: string): { scene: Scene; lights: Map<string, string[]> } {
  const self = whoOf(who)!
  const through = closureOf(who)
  const nodes: SceneNode[] = [
    {
      id: AS_ID,
      kind: 'identity',
      shape: 'card',
      label: self.name,
      ...(self.kind === 'root' ? { sublabel: 'Root' } : {}),
      icon: { glyph: self.kind === 'role' ? 'role' : 'identity' },
      ...(self.signsIn ? { emblem: { glyph: 'identity', title: 'Signs in' } } : {}),
      tone: 'who',
      column: 0,
      ...(through.length > 0
        ? {
            rows: through.map((id) => ({
              id: `through.${id}`,
              icon: { glyph: whoOf(id)?.kind === 'role' ? 'role' : 'identity' },
              label: whoOf(id)?.name ?? id,
            })),
            rowsAlways: true as const,
          }
        : {}),
      ...(self.signsIn ? {} : { badges: [{ label: 'estimated', tone: 'warning', outline: true }] }),
    },
  ]
  const links: SceneLink[] = []
  const walks = new Map<string, string[]>()
  for (const resource of RESOURCES) {
    const verdicts = verdictsOf(who, resource.id)
    const rules = rulesOf(resource)
    nodes.push({
      id: RES(resource.id),
      kind: resource.kind === 'data' ? 'class' : 'method',
      shape: 'card',
      label: resource.name,
      ...(resource.of ? { sublabel: resource.of } : {}),
      icon: { glyph: resource.kind === 'data' ? 'class' : 'action' },
      tone: resource.kind === 'data' ? 'node' : 'fn',
      column: 1,
      group: resource.kind === 'data' ? 'g.data' : 'g.calls',
      badges: verdicts.filter(reaches).flatMap((verdict) => verdictBadge(verdict) ?? []),
      rules: rules.map((rule) => ruleRow(rule, who)),
      ...(verdicts.some(reaches) ? {} : { faded: true }),
    })
    const reached = verdicts.filter(reaches)
    const line = `as>${resource.id}`
    if (reached.length > 0)
      links.push({
        id: line,
        kind: 'access',
        label: [...new Set(reached.map((verdict) => patternOf(who, verdict)))].join(' · '),
        from: { nodes: [AS_ID] },
        to: { nodes: [RES(resource.id)] },
        directed: true,
        tone: reached[0]!.op,
        ...(reached.some((verdict) => verdict.certainty === 'estimated') ? { dashed: true } : {}),
      })
    for (const rule of rules) {
      const lit = reached.some((verdict) => verdict.op === rule.op && verdict.gate === rule.gate)
      walks.set(rule.id, lit ? [AS_ID, line, RES(resource.id)] : [RES(resource.id)])
    }
  }
  for (const node of nodes)
    for (const row of node.rules ?? []) {
      const walk = walks.get(row.id)
      if (walk && row.emphasis === 'lit') row.walk = walk
    }
  return {
    scene: {
      key: `concept-map:${who}`,
      nodes,
      links,
      groups: [
        { id: 'g.data', label: 'Data', hue: 210 },
        { id: 'g.calls', label: 'Calls', hue: 280 },
      ],
      folded: [],
      linkNames: 'rest',
    },
    lights: walks,
  }
}
