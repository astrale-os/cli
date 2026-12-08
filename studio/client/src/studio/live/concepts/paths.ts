/**
 * PROTOTYPE — Concept A, Paths: access as one graph, Who → Through → Way in → Data and Calls,
 * around one pivot. Centred on an identity, it reads what it may do and the way to each; on a
 * Class or a Method, who may, and how; on a Policy or a grant, whom it admits and to what. Every
 * question is the same gesture: pick a card, and the graph turns around it.
 */

import type { Scene, SceneBadge, SceneLink, SceneNode, SceneTone } from '../../scene/types'

import {
  closureOf,
  gateOf,
  pathOf,
  reaches,
  RESOURCES,
  resourceOf,
  type Op,
  type Step,
  STEPS,
  type Verdict,
  verdictOf,
  WHO,
  whoOf,
} from './facts'

export type Pivot = { kind: 'who' | 'resource' | 'gate'; id: string }

export const WHO_ID = (id: string) => `who.${id}`
export const GATE_ID = (id: string) => `gate.${id}`
export const RES_ID = (id: string) => `res.${id}`
const LINK_ID = (step: Pick<Step, 'from' | 'to'>) => `step.${step.from}>${step.to}`

/** A scene id back to what it stands for. */
export function pivotOf(id: string): Pivot | undefined {
  const [head, ...rest] = id.split('.')
  const key = rest.join('.')
  if (head === 'who' && whoOf(key)) return { kind: 'who', id: key }
  if (head === 'gate' && gateOf(key)) return { kind: 'gate', id: key }
  if (head === 'res' && resourceOf(key)) return { kind: 'resource', id: key }
  return undefined
}

const sceneIdOf = (id: string) => (whoOf(id) ? WHO_ID(id) : gateOf(id) ? GATE_ID(id) : RES_ID(id))

const OP_TONE: Record<string, SceneTone> = {
  read: 'read',
  update: 'update',
  delete: 'delete',
  call: 'call',
}

const VERB: Record<Op, [string, string]> = {
  read: ['reads', 'can’t read'],
  update: ['updates', 'can’t update'],
  delete: ['deletes', 'can’t delete'],
  call: ['may call', 'can’t call'],
}

/**
 * A verdict as a badge: what it lets do, and how much of it (`reads 1/3`), in its outcome's hue;
 * hollow when estimated.
 */
export function verdictBadge(verdict: Verdict | undefined): SceneBadge | undefined {
  if (!verdict) return undefined
  const tone: SceneTone =
    verdict.certainty === 'unknown'
      ? 'warning'
      : verdict.outcome === 'allowed'
        ? 'success'
        : verdict.outcome === 'refused'
          ? 'delete'
          : 'warning'
  const [may, mayNot] = VERB[verdict.op]
  const share = verdict.share && verdict.op === 'read' ? ` ${verdict.share}` : ''
  return {
    label:
      verdict.certainty === 'unknown' ? 'can’t tell' : reaches(verdict) ? `${may}${share}` : mayNot,
    tone,
    title:
      verdict.certainty === 'exact'
        ? 'Answered by the instance, as this identity'
        : verdict.certainty === 'estimated'
          ? 'Estimated by Studio from the instance’s rules: it cannot view as this identity'
          : (verdict.why ?? 'Neither the instance nor Studio can tell'),
    ...(verdict.certainty === 'estimated' ? { outline: true } : {}),
  }
}

/** What is asked of a resource: a Class is read, updated, deleted; a Method, called. */
export const opsOf = (resource: string): Op[] =>
  resourceOf(resource)?.kind === 'call' ? ['call'] : ['read', 'update', 'delete']

/** An identity's verdicts on a resource, one per operation asked of it. */
export const verdictsOf = (who: string, resource: string): Verdict[] =>
  opsOf(resource).flatMap((op) => verdictOf(who, resource, op) ?? [])

/** The badges of an identity's verdicts on a resource: each it reaches, else its first refusal. */
function badgesOf(verdicts: Verdict[], all = false): SceneBadge[] {
  const shown = all ? verdicts : verdicts.filter(reaches)
  return (shown.length > 0 ? shown : verdicts.slice(0, 1)).flatMap(
    (verdict) => verdictBadge(verdict) ?? [],
  )
}

function whoNode(id: string, column: number, badges: SceneBadge[] = [], quiet = false): SceneNode {
  const who = whoOf(id)!
  return {
    id: WHO_ID(id),
    kind: 'identity',
    shape: 'card',
    label: who.name,
    ...(who.kind === 'root' ? { sublabel: 'Root' } : {}),
    icon: { glyph: who.kind === 'role' ? 'role' : 'identity' },
    ...(who.kind === 'person' || who.kind === 'root'
      ? { emblem: { glyph: 'identity', title: 'Signs in' } }
      : {}),
    tone: 'who',
    column,
    ...(badges.length > 0 ? { badges } : {}),
    ...(quiet ? { absent: true, faded: true } : {}),
  }
}

function gateNode(id: string, quiet = false): SceneNode {
  const gate = gateOf(id)!
  return {
    id: GATE_ID(id),
    kind: 'gate',
    shape: 'card',
    label: gate.name,
    subtitle: gate.says,
    icon: {
      glyph:
        gate.kind === 'policy'
          ? 'policy'
          : gate.kind === 'grant'
            ? 'grant'
            : gate.kind === 'open'
              ? 'true'
              : 'false',
    },
    tone: 'who',
    column: 2,
    ...(quiet ? { absent: true } : {}),
  }
}

function resourceNode(id: string, badges: SceneBadge[] = [], quiet = false): SceneNode {
  const resource = resourceOf(id)!
  return {
    id: RES_ID(id),
    kind: resource.kind === 'data' ? 'class' : 'method',
    shape: 'card',
    label: resource.name,
    ...(resource.of ? { sublabel: resource.of } : {}),
    icon: { glyph: resource.kind === 'data' ? 'class' : 'action' },
    tone: resource.kind === 'data' ? 'node' : 'fn',
    column: 3,
    group: resource.kind === 'data' ? 'g.data' : 'g.calls',
    ...(badges.length > 0 ? { badges } : {}),
    ...(quiet ? { absent: true, faded: true } : {}),
  }
}

function stepLink(step: Step): SceneLink {
  return {
    id: LINK_ID(step),
    kind: step.kind,
    label: step.says,
    from: { nodes: [sceneIdOf(step.from)] },
    to: { nodes: [sceneIdOf(step.to)] },
    directed: true,
    tone: step.op ? OP_TONE[step.op]! : step.kind === 'member' ? 'muted' : 'who',
    ...(step.kind === 'member' ? { dashed: true } : {}),
  }
}

/** The way an identity reaches a gate everyone passes: drawn, though the instance records no edge. */
const everyone = (who: string, gate: string): Step => ({
  from: who,
  to: gate,
  says: gate === 'o.anyone' ? 'anyone' : 'is',
  kind: 'matches',
})

/** The steps of `who`'s way to `resource`, by the gate its verdict names. */
export function wayOf(who: string, resource: string, verdict: Verdict | undefined): Step[] {
  if (!verdict?.gate || !reaches(verdict)) return []
  const path = pathOf(who, resource, verdict.gate)
  if (path.length > 0) return path
  const opens = STEPS.find((step) => step.from === verdict.gate && step.to === resource)
  return opens ? [everyone(who, verdict.gate), opens] : []
}

/** The columns' headings; the last column's two groups, Data and Calls, name themselves. */
const BANDS = [
  { column: 0, label: 'Who' },
  { column: 1, label: 'Through' },
  { column: 2, label: 'Way in' },
]

const GROUPS = [
  { id: 'g.data', label: 'Data', hue: 210 },
  { id: 'g.calls', label: 'Calls', hue: 280 },
]

/** The Scene around a pivot, and the ids each selection lights: its way, at most one per card. */
export function pathsScene(pivot: Pivot): { scene: Scene; ways: Map<string, string[]> } {
  const nodes = new Map<string, SceneNode>()
  const links = new Map<string, SceneLink>()
  const ways = new Map<string, string[]>()
  const add = (node: SceneNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node)
  }
  const walk = (steps: Step[], badgesOf: (id: string) => SceneBadge[]) => {
    for (const step of steps) {
      for (const end of [step.from, step.to]) {
        if (whoOf(end)) add(whoNode(end, end === steps[0]!.from ? 0 : 1, badgesOf(end)))
        else if (gateOf(end)) add(gateNode(end))
        else add(resourceNode(end, badgesOf(end)))
      }
      links.set(LINK_ID(step), stepLink(step))
    }
    return steps.flatMap((step) => [sceneIdOf(step.from), LINK_ID(step), sceneIdOf(step.to)])
  }
  /** Every way `who` reaches `resource`, one per operation it reaches, merged. */
  const waysOf = (who: string, resource: string, badges: SceneBadge[], on: 'who' | 'resource') => [
    ...new Set(
      verdictsOf(who, resource).flatMap((verdict) =>
        walk(wayOf(who, resource, verdict), (id) =>
          id === (on === 'who' ? who : resource) ? badges : [],
        ),
      ),
    ),
  ]

  if (pivot.kind === 'who') {
    const who = pivot.id
    add(whoNode(who, 0))
    for (const member of closureOf(who)) add(whoNode(member, 1))
    for (const resource of RESOURCES) {
      const verdicts = verdictsOf(who, resource.id)
      const badges = badgesOf(verdicts, true)
      const way = waysOf(who, resource.id, badges, 'resource')
      add(resourceNode(resource.id, badges, !verdicts.some(reaches)))
      ways.set(RES_ID(resource.id), way)
    }
  } else if (pivot.kind === 'resource') {
    const resource = pivot.id
    add(resourceNode(resource))
    for (const step of STEPS)
      if (step.kind === 'opens' && step.to === resource && step.from !== 'g.root')
        add(gateNode(step.from))
    for (const who of WHO) {
      if (who.kind !== 'person' && who.kind !== 'root') continue
      const verdicts = verdictsOf(who.id, resource)
      const badges = badgesOf(verdicts)
      const way = waysOf(who.id, resource, badges, 'who')
      if (way.length === 0) add(whoNode(who.id, 0, badges, true))
      ways.set(WHO_ID(who.id), way)
    }
  } else {
    const gate = pivot.id
    add(gateNode(gate))
    for (const step of STEPS)
      if (step.kind === 'opens' && step.from === gate) add(resourceNode(step.to))
    for (const who of WHO) {
      if (who.kind !== 'person') continue
      const held = RESOURCES.flatMap((resource) =>
        verdictsOf(who.id, resource.id).filter(
          (verdict) => verdict.gate === gate && reaches(verdict),
        ),
      )
      const way = [
        ...new Set(
          held.flatMap((verdict) =>
            walk(wayOf(who.id, verdict.resource, verdict), (id) =>
              id === who.id ? [{ label: 'matches', tone: 'success' }] : [],
            ),
          ),
        ),
      ]
      if (way.length === 0)
        add(whoNode(who.id, 0, [{ label: 'not matched', tone: 'delete' }], true))
      ways.set(WHO_ID(who.id), way)
    }
  }

  const used = new Set([...nodes.values()].map((node) => node.group))
  const groups = GROUPS.filter((group) => used.has(group.id))
  return {
    scene: {
      key: `concept-paths:${pivot.kind}:${pivot.id}`,
      nodes: [...nodes.values()],
      links: [...links.values()],
      groups,
      folded: [],
      bands: BANDS,
      linkNames: 'rest',
    },
    ways,
  }
}

/** The ids a way lights: each step's ends and its line. */
export const litOf = (steps: readonly Step[]): string[] => [
  ...new Set(steps.flatMap((step) => [sceneIdOf(step.from), LINK_ID(step), sceneIdOf(step.to)])),
]

/**
 * One verdict's scene: its way, when it has one; else the identity, the rules that would open the
 * operation, each unmatched, and what they guard — why not, drawn.
 */
export function cellScene(who: string, resource: string, op: Op): Scene {
  const verdict = verdictOf(who, resource, op)
  const way = wayOf(who, resource, verdict)
  const nodes = new Map<string, SceneNode>()
  const links: SceneLink[] = []
  const add = (node: SceneNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node)
  }
  const badges = verdict ? [verdictBadge(verdict)!] : []
  if (way.length > 0) {
    for (const step of way) {
      for (const end of [step.from, step.to])
        if (whoOf(end)) add(whoNode(end, end === who ? 0 : 1))
        else if (gateOf(end)) add(gateNode(end))
        else add(resourceNode(end, badges))
      links.push(stepLink(step))
    }
  } else {
    add(whoNode(who, 0))
    add(resourceNode(resource, badges, true))
    for (const step of STEPS)
      if (
        step.kind === 'opens' &&
        step.to === resource &&
        step.op === op &&
        step.from !== 'g.root'
      ) {
        add(gateNode(step.from, true))
        links.push({
          ...stepLink({ from: who, to: step.from, says: 'not matched', kind: 'matches' }),
          tone: 'delete',
          dashed: true,
        })
        links.push(stepLink(step))
      }
  }
  return {
    key: `concept-cell:${who}|${resource}|${op}`,
    nodes: [...nodes.values()],
    links,
    groups: GROUPS.filter((group) => [...nodes.values()].some((node) => node.group === group.id)),
    folded: [],
    bands: BANDS,
    linkNames: 'rest',
  }
}
