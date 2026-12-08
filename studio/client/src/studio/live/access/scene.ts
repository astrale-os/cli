/**
 * Access as one graph around a pivot, read left to right: Who → Through → Way in → Data and Calls.
 * Turned around someone, it draws what they reach and the way to each; around a Class, a Method or
 * a function, who reaches it and how; around a Policy, whom it admits and to what.
 *
 * A way is its steps: the identity, the ones it acts through up to the one that holds the check
 * (its witness), the gate it passes, what the gate guards. A condition left (`if …`) is written on
 * the step that reads it, the gate's into what it guards. A refusal draws, once lit, the gates not
 * matched. What is not known yet says so, and why on hover.
 */

import type { Scene, SceneBadge, SceneLink, SceneNode, SceneTone } from '../../scene/types'
import type { Member, Reach, Who } from './adapter'
import type { Lexicon } from './engine/words'
import type { AccessModel, Gate, Op, Site, Thing } from './model'

import { joined } from '../../project/words'
import { policyWords } from '../../rules/policy-names'
import { guardedBy, policyVerdict, siteKey } from './adapter'
import { gatesOf } from './model'
import { type Missing, type Verdict, VERBS, verdictWords } from './verdicts'

export type Pivot =
  | { readonly kind: 'who'; readonly id: string }
  | { readonly kind: 'thing'; readonly id: string }
  | { readonly kind: 'gate'; readonly id: string }

export const pivotKey = (pivot: Pivot) => `${pivot.kind}:${pivot.id}`

export const whoId = (id: string) => `who.${id}`
/** An identity drawn as one someone acts through: its own card, in the Through column. */
export const viaId = (id: string) => `via.${id}`
export const OTHERS = 'who.others'

/** A scene id back to the pivot it turns the graph around. */
export function pivotOf(id: string, model: AccessModel): Pivot | undefined {
  if (id === OTHERS) return undefined
  if (id.startsWith('who.')) return { kind: 'who', id: id.slice('who.'.length) }
  if (id.startsWith('via.')) return { kind: 'who', id: id.slice('via.'.length) }
  if (model.gates.has(id)) return { kind: 'gate', id }
  if (model.things.some((thing) => thing.id === id)) return { kind: 'thing', id }
  return undefined
}

const BANDS = [
  { column: 0, label: 'Who' },
  { column: 1, label: 'Through' },
  { column: 2, label: 'Way in' },
]
const DATA = { id: 'g.data', label: 'Data', hue: 210 }
const CALLS = { id: 'g.calls', label: 'Calls', hue: 280 }

const OP_TONE: Readonly<Record<Op, SceneTone>> = {
  read: 'read',
  traverse: 'traverse',
  create: 'create',
  update: 'update',
  delete: 'delete',
  call: 'call',
}

/** How a step of a composition reads, from the identity to the one it acts through. */
const JOINED_WORDS = { extends: 'acts as', constrained: 'limited by', excluded: 'excluded from' }

/** A Policy's name in words, as a list says it: `May read Ticket`. */
export function gateName(gate: Gate, model: AccessModel): string {
  if (gate.kind !== 'policy') return gate.name
  const classes = new Map([...model.names.values()].map((name) => [name.toLowerCase(), name]))
  const words = policyWords(gate.name, classes).join(' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** How a thing names what its rules read: a Class's Node by the Class, a Method's by its own. */
export function lexiconOf(thing: Thing | undefined, model: AccessModel): Lexicon {
  const object = thing?.kind === 'data' ? thing.name : thing?.owner
  return {
    ...(object ? { object } : {}),
    name: (key) => model.names.get(key),
  }
}

/** A verdict as a badge: what it lets do, in its outcome's hue; what is not known, hollow. */
export function verdictBadge(verdict: Verdict, op: Op, lexicon: Lexicon): SceneBadge {
  const [may, mayNot] = VERBS[op]!
  switch (verdict.state) {
    case 'allowed':
      return { label: may, tone: 'success', title: basisWords(verdict) }
    case 'refused':
      return { label: mayNot, tone: 'delete', title: basisWords(verdict) }
    case 'if':
      return {
        label: verdict.share ? `${may} ${verdict.share.seen}/${verdict.share.of}` : `${may} if`,
        tone: 'warning',
        title: verdictWords(verdict, op, lexicon),
      }
    case 'unknown':
      return {
        label: `${op}: can’t tell yet`,
        tone: 'warning',
        outline: true,
        title: verdict.missing?.why ?? 'Not known yet',
      }
  }
}

export function basisWords(verdict: Verdict): string {
  switch (verdict.basis) {
    case 'instance':
      return 'Answered by the instance, as this identity'
    case 'engine':
      return 'Decided on the instance’s rules and what its root reads'
    case 'root':
      return 'The root passes every gate'
    default:
      return 'Read from the installed Schema'
  }
}

/** What a way's step into a gate says, by the gate's kind and the verdict. */
function matchWords(gate: Gate, verdict: Verdict): string {
  if (verdict.state === 'unknown') return 'can’t tell yet'
  if (verdict.state === 'if') return 'may match'
  if (gate.kind === 'open') return 'anyone'
  if (gate.kind === 'signed-in') return 'signed in'
  if (gate.kind === 'root') return 'is root'
  return 'matches'
}

interface Building {
  nodes: Map<string, SceneNode>
  links: Map<string, SceneLink>
  /** what each gate→thing step says, by link id: each operation's best answer, said once */
  says: Map<string, Map<Op, Said>>
  /** what each step into a gate says, by link id: the best answer of every way it carries */
  matched: Map<string, Verdict['state']>
  ways: Map<string, Set<string>>
}

const linkId = (from: string, to: string) => `step.${from}>${to}`

/** What a step says of one operation, for whoever it says the most of: each condition, once. */
interface Said {
  readonly state: Verdict['state']
  readonly conditions: Set<string>
}

/** Which answer a shared step says first: a condition, written where it is read, then a yes. */
const RANK: Readonly<Record<Verdict['state'], number>> = {
  if: 0,
  allowed: 1,
  unknown: 2,
  refused: 3,
}

/** Which answer a shared step into a gate says: a match, then a condition, then not known. */
const MATCH_RANK: Readonly<Record<Verdict['state'], number>> = {
  allowed: 0,
  if: 1,
  unknown: 2,
  refused: 3,
}

/** The longest condition a step writes whole; a longer one is cut, read whole on the Inspector. */
const CONDITION_MOST = 56

const shortened = (words: string) => {
  if (words.length <= CONDITION_MOST) return words
  const cut = words.lastIndexOf(' ', CONDITION_MOST)
  return `${words.slice(0, cut > 0 ? cut : CONDITION_MOST)}…`
}

/**
 * What a step into a thing says: the operations it lets through, then each condition once, after
 * the operations it holds for (`read and traverse if …`), then what is not known, one by one.
 */
function stepLabel(said: ReadonlyMap<Op, Said>): string {
  const plain: Op[] = []
  const conditions = new Map<string, Op[]>()
  const unknown: Op[] = []
  for (const [op, each] of said) {
    if (each.state === 'unknown') unknown.push(op)
    else if (each.state !== 'if') plain.push(op)
    else
      for (const condition of each.conditions)
        conditions.set(condition, [...(conditions.get(condition) ?? []), op])
  }
  return [
    ...(plain.length > 0 ? [plain.join(' · ')] : []),
    ...[...conditions].map(([condition, ops]) => `${joined(ops, 'and')} ${shortened(condition)}`),
    ...unknown.map((op) => `${op}: can’t tell yet`),
  ].join(' · ')
}

function whoNode(
  who: Who,
  column: number,
  badges: readonly SceneBadge[] = [],
  quiet = false,
): SceneNode {
  return {
    id: column === 0 ? whoId(who.id) : viaId(who.id),
    kind: 'identity',
    shape: 'card',
    label: who.kind === 'root' ? 'You' : who.name,
    ...(who.kind === 'root' ? { sublabel: 'Root' } : who.detail ? { subtitle: who.detail } : {}),
    icon: { glyph: who.kind === 'role' ? 'role' : 'identity' },
    ...(who.signsIn && who.kind !== 'root'
      ? { emblem: { glyph: 'identity', title: 'Signs in' } }
      : {}),
    tone: 'who',
    column,
    ...(badges.length > 0 ? { badges: [...badges] } : {}),
    ...(quiet ? { absent: true, faded: true } : {}),
  }
}

/** One someone acts through, as someone Access may turn around. */
export const memberWho = (member: Member): Who => ({
  id: member.id,
  name: member.name,
  kind: member.kind,
  classKey: member.classKey,
})

function gateNode(gate: Gate, model: AccessModel, quiet = false): SceneNode {
  return {
    id: gate.id,
    kind: 'gate',
    shape: 'card',
    label: gateName(gate, model),
    ...(gate.description ? { subtitle: gate.description } : {}),
    icon: {
      glyph:
        gate.kind === 'policy'
          ? 'policy'
          : gate.kind === 'closed'
            ? 'false'
            : gate.kind === 'root'
              ? 'identity'
              : 'true',
    },
    tone: 'who',
    column: 2,
    // a Policy's named inputs, each with the Class it takes
    ...(gate.slots.length > 0
      ? {
          rows: gate.slots.map((slot) => ({
            id: `${gate.id}.slot.${slot.name}`,
            label: slot.name,
            ...(slot.className ? { detail: slot.className } : { detail: 'the Node checked' }),
          })),
          rowsAlways: true as const,
        }
      : {}),
    ...(quiet ? { absent: true } : {}),
  }
}

function thingNode(thing: Thing, badges: readonly SceneBadge[] = [], quiet = false): SceneNode {
  return {
    id: thing.id,
    kind: thing.kind === 'data' ? 'class' : thing.owner ? 'method' : 'function',
    shape: 'card',
    label: thing.name,
    ...(thing.owner ? { sublabel: thing.owner } : {}),
    icon: thing.icon ? { svg: thing.icon } : { glyph: thing.kind === 'data' ? 'class' : 'action' },
    tone: thing.kind === 'data' ? 'node' : 'fn',
    column: 3,
    group: thing.kind === 'data' ? DATA.id : CALLS.id,
    ...(badges.length > 0 ? { badges: [...badges] } : {}),
    ...(quiet ? { absent: true, faded: true } : {}),
  }
}

/** Whether a gate that is not a Policy admits someone: the root passes all; anyone, an open one. */
const admits = (gate: Gate, who: Who) =>
  who.kind === 'root' || gate.kind === 'open' || gate.kind === 'signed-in'

/** Adds a node once; one drawn quiet (a gate not matched) is drawn in full once a way passes it. */
function add(building: Building, node: SceneNode) {
  const known = building.nodes.get(node.id)
  if (known === undefined || (known.absent && !node.absent)) building.nodes.set(node.id, node)
}

function link(
  building: Building,
  from: string,
  to: string,
  label: string,
  more: Partial<SceneLink> = {},
): string {
  const id = linkId(from, to)
  const known = building.links.get(id)
  // a step drawn only while lit (not matched) is drawn at rest once a way takes it
  if (known === undefined || (known.latent && !more.latent))
    building.links.set(id, {
      id,
      kind: 'step',
      label,
      from: { nodes: [from] },
      to: { nodes: [to] },
      directed: true,
      ...more,
    })
  return id
}

/**
 * The step from someone, or one they act through, into a gate: shared by every way that takes it,
 * it says the best of them, a match before a condition before what is not known.
 */
function matchStep(building: Building, from: string, gate: Gate, verdict: Verdict): string {
  const id = linkId(from, gate.id)
  const known = building.matched.get(id)
  if (known === undefined || MATCH_RANK[verdict.state] < MATCH_RANK[known]) {
    building.matched.set(id, verdict.state)
    building.links.set(id, {
      id,
      kind: 'step',
      label: matchWords(gate, verdict),
      from: { nodes: [from] },
      to: { nodes: [gate.id] },
      directed: true,
      tone: verdict.state === 'unknown' ? 'warning' : 'who',
      ...(verdict.state === 'allowed' ? {} : { dashed: true }),
    })
  }
  return id
}

/** The member chain from someone to one they act through, as their composition was read. */
function chain(reach: Reach, witness: string): Member[] {
  const steps: Member[] = []
  let at = reach.through.find((each) => each.id === witness)
  while (at && steps.length <= reach.through.length) {
    steps.unshift(at)
    if (at.from === reach.who.id) break
    const from = at.from
    at = reach.through.find((each) => each.id === from)
  }
  return steps
}

/**
 * Draws `reach`'s way to `thing` at each of its sites, and returns the ids it lights: every step
 * of each way in; for a refusal, the gates not matched, drawn only while lit.
 */
function drawWay(
  building: Building,
  model: AccessModel,
  reach: Reach,
  thing: Thing,
  who: string,
  only?: string,
): string[] {
  const lit = new Set<string>([who, thing.id])
  const lexicon = lexiconOf(thing, model)
  for (const site of thing.sites) {
    const verdict = reach.verdicts.get(siteKey(thing.id, site.op))
    if (verdict === undefined) continue
    if (verdict.state === 'refused') {
      for (const gateIdOf of verdict.notMatched) {
        if (only && gateIdOf !== only) continue
        const gate = model.gates.get(gateIdOf)
        if (!gate || gate.kind === 'closed') continue
        add(building, gateNode(gate, model, true))
        lit.add(gate.id)
        lit.add(
          link(building, who, gate.id, 'not matched', {
            tone: 'delete',
            dashed: true,
            latent: true,
          }),
        )
        lit.add(stepInto(building, gate.id, thing, site.op, verdict, lexicon, true))
      }
      continue
    }
    for (const step of verdict.way) {
      if (only && step.gate !== only) continue
      const gate = model.gates.get(step.gate)
      if (!gate) continue
      add(building, gateNode(gate, model))
      lit.add(gate.id)
      let from = who
      if (step.witness && step.witness !== reach.who.id)
        for (const member of chain(reach, step.witness)) {
          const to = viaId(member.id)
          add(building, whoNode(memberWho(member), 1))
          lit.add(to)
          lit.add(
            link(building, from, to, JOINED_WORDS[member.joined], { tone: 'muted', dashed: true }),
          )
          from = to
        }
      lit.add(matchStep(building, from, gate, verdict))
      lit.add(stepInto(building, gate.id, thing, site.op, verdict, lexicon, false))
    }
  }
  return [...lit]
}

/** The step from a gate into what it guards, saying each operation, or the condition it reads. */
function stepInto(
  building: Building,
  gate: string,
  thing: Thing,
  op: Op,
  verdict: Verdict,
  lexicon: Lexicon,
  latent: boolean,
): string {
  const id = linkId(gate, thing.id)
  const said = building.says.get(id) ?? new Map<Op, Said>()
  const known = said.get(op)
  const condition = verdict.state === 'if' ? verdictWords(verdict, op, lexicon) : ''
  // the step shared by everyone drawn says the best of what it carries for any of them
  if (known === undefined || RANK[verdict.state] < RANK[known.state])
    said.set(op, { state: verdict.state, conditions: new Set([condition]) })
  else if (RANK[verdict.state] === RANK[known.state]) known.conditions.add(condition)
  building.says.set(id, said)
  const drawn = building.links.get(id)
  if (drawn === undefined || (drawn.latent && !latent))
    building.links.set(id, {
      id,
      kind: 'step',
      label: '',
      from: { nodes: [gate] },
      to: { nodes: [thing.id] },
      directed: true,
      tone: OP_TONE[op],
      ...(latent ? { latent: true, dashed: true } : {}),
    })
  return id
}

/**
 * What a thing's verdicts for someone say at a glance: each known operation's badge, then one
 * `can’t tell yet` for all that are not known, which operations and why on hover.
 */
function badgesFor(reach: Reach, thing: Thing, model: AccessModel): SceneBadge[] {
  const lexicon = lexiconOf(thing, model)
  const badges: SceneBadge[] = []
  const unknown: string[] = []
  for (const site of sitesFor(reach, thing)) {
    const verdict = reach.verdicts.get(siteKey(thing.id, site.op))
    if (verdict?.state === 'unknown')
      unknown.push(`${site.op}: ${verdict.missing?.why ?? 'Not known yet'}`)
    else if (verdict) badges.push(verdictBadge(verdict, site.op, lexicon))
  }
  if (unknown.length > 0)
    badges.push({
      label: 'can’t tell yet',
      tone: 'warning',
      outline: true,
      title: unknown.join('\n'),
    })
  return badges
}

/** Shut to all: no one but the root passes it, which says nothing about whoever is asked. */
const shut = (site: Site) => site.plan.kind === 'gate' && site.plan.gate === 'closed'

/** The sites worth saying for someone: every one for the root; else those someone may pass. */
export const sitesFor = (reach: Reach, thing: Thing): readonly Site[] =>
  reach.who.kind === 'root' ? thing.sites : thing.sites.filter((site) => !shut(site))

export const reachesAny = (reach: Reach, thing: Thing) =>
  thing.sites.some((site) => reach.verdicts.get(siteKey(thing.id, site.op))?.state !== 'refused')

/** The Scene around a pivot, and the ids each other end's way lights, by its scene id. */
export function pathsScene({
  model,
  pivot,
  reaches,
  partial,
}: {
  model: AccessModel
  pivot: Pivot
  /** what each identity drawn reaches: the pivot's alone, around someone */
  reaches: readonly Reach[]
  /** more may, unasked: drawn as everyone else, not known */
  partial?: Missing
}): { scene: Scene; ways: Map<string, string[]> } {
  const building: Building = {
    nodes: new Map(),
    links: new Map(),
    says: new Map(),
    matched: new Map(),
    ways: new Map(),
  }
  const ways = new Map<string, string[]>()

  if (pivot.kind === 'who') {
    const reach = reaches.find((each) => each.who.id === pivot.id)
    if (reach) {
      add(building, whoNode(reach.who, 0))
      for (const member of reach.through) add(building, whoNode(memberWho(member), 1))
      for (const thing of model.things) {
        if (sitesFor(reach, thing).length === 0) continue
        const reached = reachesAny(reach, thing)
        add(building, thingNode(thing, badgesFor(reach, thing, model), !reached))
        ways.set(thing.id, drawWay(building, model, reach, thing, whoId(reach.who.id)))
      }
    }
  } else if (pivot.kind === 'thing') {
    const thing = model.things.find((each) => each.id === pivot.id)
    if (thing) {
      add(building, thingNode(thing))
      for (const site of thing.sites)
        for (const gate of gatesOf(site)) {
          const found = model.gates.get(gate)
          if (found && found.kind !== 'closed') add(building, gateNode(found, model))
        }
      for (const reach of reaches) {
        const reached = reachesAny(reach, thing)
        add(building, whoNode(reach.who, 0, badgesFor(reach, thing, model), !reached))
        ways.set(whoId(reach.who.id), drawWay(building, model, reach, thing, whoId(reach.who.id)))
      }
    }
  } else {
    const gate = model.gates.get(pivot.id)
    if (gate) {
      add(building, gateNode(gate, model))
      const guarded =
        gate.key !== undefined
          ? guardedBy(model, gate.key)
          : model.things.flatMap((thing) => {
              const ops = thing.sites
                .filter((site) => gatesOf(site).includes(gate.id))
                .map((site) => site.op)
              return ops.length > 0 ? [{ thing, ops }] : []
            })
      for (const { thing } of guarded) add(building, thingNode(thing))
      for (const reach of reaches) {
        const verdict = gate.key !== undefined ? policyVerdict(reach, model, gate.key) : undefined
        const badges: SceneBadge[] =
          verdict === undefined
            ? [
                admits(gate, reach.who)
                  ? { label: 'matches', tone: 'success', title: 'Read from the installed Schema' }
                  : {
                      label: 'not matched',
                      tone: 'delete',
                      title: 'Read from the installed Schema',
                    },
              ]
            : [
                verdict.state === 'allowed'
                  ? { label: 'matches', tone: 'success', title: basisWords(verdict) }
                  : verdict.state === 'refused'
                    ? { label: 'not matched', tone: 'delete', title: basisWords(verdict) }
                    : verdict.state === 'if'
                      ? {
                          label: 'matches if',
                          tone: 'warning',
                          title: verdictWords(verdict, 'call'),
                        }
                      : {
                          label: 'can’t tell yet',
                          tone: 'warning',
                          outline: true,
                          title: verdict.missing?.why ?? 'Not known yet',
                        },
              ]
        const lit = new Set<string>()
        for (const { thing } of guarded)
          for (const id of drawWay(building, model, reach, thing, whoId(reach.who.id), gate.id))
            lit.add(id)
        const matched =
          verdict === undefined ? admits(gate, reach.who) : verdict.state !== 'refused'
        add(building, whoNode(reach.who, 0, badges, !matched))
        ways.set(whoId(reach.who.id), [...lit])
      }
    }
  }

  if (pivot.kind !== 'who' && partial) {
    add(building, {
      id: OTHERS,
      kind: 'identity',
      shape: 'card',
      label: 'Everyone else',
      icon: { glyph: 'identity' },
      tone: 'who',
      column: 0,
      badges: [{ label: 'can’t tell yet', tone: 'warning', outline: true, title: partial.why }],
      absent: true,
    })
  }

  // each gate's step into what it guards says every operation, or condition, it carries
  for (const [id, said] of building.says) {
    const step = building.links.get(id)
    if (step === undefined) continue
    building.links.set(id, {
      ...step,
      label: stepLabel(said),
      ...([...said.values()].some((each) => each.state === 'unknown')
        ? { tone: 'warning' as const }
        : {}),
    })
  }

  const nodes = [...building.nodes.values()]
  const used = new Set(nodes.map((node) => node.group))
  return {
    scene: {
      key: `live-access:${pivotKey(pivot)}:${reaches.map((each) => each.who.id).join(',')}:${nodes.length}`,
      nodes,
      links: [...building.links.values()],
      groups: [DATA, CALLS].filter((group) => used.has(group.id)),
      folded: [],
      bands: BANDS,
      linkNames: 'rest',
      ...(nodes.length === 0 ? { empty: 'Nothing to draw' } : {}),
    },
    ways,
  }
}
