/**
 * PROTOTYPE — Live Access concepts. What a live instance can tell of who may do what, on the
 * fixture CRM, shaped as the instance would answer it. Nothing here is read from an instance yet:
 * these are the facts each concept draws, so the three can be compared on the same ground.
 *
 * - Identities, their memberships (`extends_with`), the grants they hold and the Policies the
 *   Schema writes are read as the root: raw facts, exact.
 * - A verdict is `exact` when the instance answered it as the identity (View as impersonates an
 *   identity that signs in); `estimated` when Studio's own rules decided it on the instance's facts
 *   (groups and Roles, which cannot be viewed as); `unknown` when neither can tell, with why.
 */

export type Outcome = 'allowed' | 'partly' | 'refused' | 'unknown'
export type Certainty = 'exact' | 'estimated' | 'unknown'
export type Op = 'read' | 'update' | 'delete' | 'call'

export interface Who {
  id: string
  name: string
  kind: 'root' | 'person' | 'group' | 'role'
  /** It signs in: the instance views as it, so its verdicts are exact. */
  signsIn: boolean
}

/** A way in: a grant an identity holds, a Policy it may match, or what the Schema alone says. */
export interface Gate {
  id: string
  kind: 'grant' | 'policy' | 'open' | 'domain'
  name: string
  /** The rule in a few words, as the Rules lens reads it. */
  says: string
}

export interface Resource {
  id: string
  kind: 'data' | 'call'
  name: string
  /** A Method's Class. */
  of?: string
  /** How many Nodes the root reads of a Class. */
  nodes?: number
  static?: true
}

/** One step of a path: an identity is a member of another, holds or matches a gate, a gate opens. */
export interface Step {
  from: string
  to: string
  /** what the line says */
  says: string
  kind: 'member' | 'holds' | 'matches' | 'opens'
  op?: Op
}

export interface Verdict {
  who: string
  resource: string
  op: Op
  outcome: Outcome
  certainty: Certainty
  /** Of a Class's Nodes, how many: `1/3`. */
  share?: string
  /** Why it is unknown, or what decided it, in a few words. */
  why?: string
  /** The gate that decided it, when one did: its path is the identity's way to this gate. */
  gate?: string
}

export const WHO: readonly Who[] = [
  { id: 'root', name: 'You', kind: 'root', signsIn: true },
  { id: 'ada', name: 'Ada Lovelace', kind: 'person', signsIn: true },
  { id: 'grace', name: 'Grace Hopper', kind: 'person', signsIn: true },
  { id: 'max', name: 'Max Planck', kind: 'person', signsIn: true },
  { id: 'support', name: 'Support', kind: 'group', signsIn: false },
  { id: 'agent', name: 'agent', kind: 'role', signsIn: false },
  { id: 'viewer', name: 'viewer', kind: 'role', signsIn: false },
  { id: 'manager', name: 'manager', kind: 'role', signsIn: false },
]

export const GATES: readonly Gate[] = [
  { id: 'g.root', kind: 'grant', name: 'Root', says: 'The Kernel admits its root first' },
  { id: 'g.viewer', kind: 'grant', name: 'reads Tickets', says: 'viewer holds read on Ticket' },
  { id: 'p.mayReadTicket', kind: 'policy', name: 'mayReadTicket', says: 'you are its reporter' },
  { id: 'p.hasRole.agent', kind: 'policy', name: 'hasRole agent', says: 'you hold agent' },
  { id: 'p.hasRole.manager', kind: 'policy', name: 'hasRole manager', says: 'you hold manager' },
  {
    id: 'p.mayManageInvoice',
    kind: 'policy',
    name: 'mayManageInvoice',
    says: 'you are its billed account',
  },
  { id: 'o.anyone', kind: 'open', name: 'Anyone', says: 'every caller' },
  { id: 'o.domain', kind: 'domain', name: 'Domain only', says: 'its Domain alone' },
]

export const RESOURCES: readonly Resource[] = [
  { id: 'Ticket', kind: 'data', name: 'Ticket', nodes: 3 },
  { id: 'Invoice', kind: 'data', name: 'Invoice', nodes: 2 },
  { id: 'Invoice.settle', kind: 'call', name: 'settle', of: 'Invoice' },
  { id: 'Invoice.remind', kind: 'call', name: 'remind', of: 'Invoice' },
  { id: 'Invoice.search', kind: 'call', name: 'search', of: 'Invoice', static: true },
  { id: 'Invoice.remindOverdue', kind: 'call', name: 'remindOverdue', of: 'Invoice', static: true },
]

/** The graph of access as the root reads it: memberships, holdings, and what each gate opens. */
export const STEPS: readonly Step[] = [
  { from: 'grace', to: 'support', says: 'member of', kind: 'member' },
  { from: 'support', to: 'agent', says: 'holds', kind: 'member' },
  { from: 'agent', to: 'viewer', says: 'includes', kind: 'member' },
  { from: 'manager', to: 'agent', says: 'includes', kind: 'member' },
  { from: 'root', to: 'g.root', says: 'is', kind: 'holds' },
  { from: 'viewer', to: 'g.viewer', says: 'holds', kind: 'holds' },
  { from: 'agent', to: 'p.hasRole.agent', says: 'holds', kind: 'holds' },
  { from: 'manager', to: 'p.hasRole.manager', says: 'holds', kind: 'holds' },
  { from: 'ada', to: 'p.mayReadTicket', says: 'reporter of 1', kind: 'matches' },
  { from: 'g.root', to: 'Ticket', says: 'all', kind: 'opens' },
  { from: 'g.root', to: 'Invoice', says: 'all', kind: 'opens' },
  { from: 'g.root', to: 'Invoice.settle', says: 'call', kind: 'opens', op: 'call' },
  { from: 'g.root', to: 'Invoice.remindOverdue', says: 'call', kind: 'opens', op: 'call' },
  { from: 'g.viewer', to: 'Ticket', says: 'read', kind: 'opens', op: 'read' },
  { from: 'p.mayReadTicket', to: 'Ticket', says: 'read', kind: 'opens', op: 'read' },
  { from: 'p.hasRole.agent', to: 'Ticket', says: 'update', kind: 'opens', op: 'update' },
  { from: 'p.hasRole.manager', to: 'Ticket', says: 'delete', kind: 'opens', op: 'delete' },
  { from: 'o.anyone', to: 'Invoice', says: 'read', kind: 'opens', op: 'read' },
  { from: 'o.anyone', to: 'Invoice.search', says: 'call', kind: 'opens', op: 'call' },
  { from: 'o.anyone', to: 'Invoice.remind', says: 'call', kind: 'opens', op: 'call' },
  { from: 'p.mayManageInvoice', to: 'Invoice.settle', says: 'call', kind: 'opens', op: 'call' },
  { from: 'o.domain', to: 'Invoice.remindOverdue', says: 'call', kind: 'opens', op: 'call' },
]

const v = (
  who: string,
  resource: string,
  op: Op,
  outcome: Outcome,
  rest: Partial<Verdict> = {},
): Verdict => ({
  who,
  resource,
  op,
  outcome,
  certainty: WHO.find((each) => each.id === who)?.signsIn ? 'exact' : 'estimated',
  ...rest,
})

/**
 * Every verdict, as the instance answers it (exact) or Studio estimates it (estimated). A call
 * whose Policy reads what it is given cannot be told before it is made: unknown.
 */
export const VERDICTS: readonly Verdict[] = [
  ...['Ticket', 'Invoice'].flatMap((resource) =>
    (['read', 'update', 'delete'] as const).map((op) =>
      v('root', resource, op, 'allowed', {
        gate: 'g.root',
        ...(op === 'read' ? { share: resource === 'Ticket' ? '3/3' : '2/2' } : {}),
      }),
    ),
  ),
  ...RESOURCES.filter((each) => each.kind === 'call').map((each) =>
    v('root', each.id, 'call', 'allowed', { gate: 'g.root' }),
  ),
  // Ada reported one Ticket
  v('ada', 'Ticket', 'read', 'partly', { share: '1/3', gate: 'p.mayReadTicket' }),
  v('ada', 'Ticket', 'update', 'refused', { why: 'Holds no agent Role' }),
  v('ada', 'Ticket', 'delete', 'refused', { why: 'Holds no manager Role' }),
  // Grace, through Support, holds agent, which includes viewer
  v('grace', 'Ticket', 'read', 'allowed', { share: '3/3', gate: 'g.viewer' }),
  v('grace', 'Ticket', 'update', 'allowed', { gate: 'p.hasRole.agent' }),
  v('grace', 'Ticket', 'delete', 'refused', { why: 'Holds no manager Role' }),
  v('max', 'Ticket', 'read', 'refused', { share: '0/3', why: 'Reported none, holds no Role' }),
  v('max', 'Ticket', 'update', 'refused', { why: 'Holds no agent Role' }),
  v('max', 'Ticket', 'delete', 'refused', { why: 'Holds no manager Role' }),
  v('support', 'Ticket', 'read', 'allowed', { share: '3/3', gate: 'g.viewer' }),
  v('support', 'Ticket', 'update', 'allowed', { gate: 'p.hasRole.agent' }),
  v('support', 'Ticket', 'delete', 'refused', { why: 'Holds no manager Role' }),
  v('agent', 'Ticket', 'read', 'allowed', { share: '3/3', gate: 'g.viewer' }),
  v('agent', 'Ticket', 'update', 'allowed', { gate: 'p.hasRole.agent' }),
  v('agent', 'Ticket', 'delete', 'refused', { why: 'Is not manager' }),
  v('viewer', 'Ticket', 'read', 'allowed', { share: '3/3', gate: 'g.viewer' }),
  v('viewer', 'Ticket', 'update', 'refused', { why: 'Is not agent' }),
  v('viewer', 'Ticket', 'delete', 'refused', { why: 'Is not manager' }),
  v('manager', 'Ticket', 'read', 'allowed', { share: '3/3', gate: 'g.viewer' }),
  v('manager', 'Ticket', 'update', 'allowed', { gate: 'p.hasRole.agent' }),
  v('manager', 'Ticket', 'delete', 'allowed', { gate: 'p.hasRole.manager' }),
  ...['ada', 'grace', 'max', 'support', 'agent', 'viewer', 'manager'].flatMap((who) => [
    v(who, 'Invoice', 'read', 'allowed', { share: '2/2', gate: 'o.anyone' }),
    v(who, 'Invoice', 'update', 'refused', { why: 'No Policy lets anyone' }),
    v(who, 'Invoice', 'delete', 'refused', { why: 'No Policy lets anyone' }),
    v(who, 'Invoice.search', 'call', 'allowed', { gate: 'o.anyone' }),
    v(who, 'Invoice.remind', 'call', 'allowed', { gate: 'o.anyone' }),
    v(who, 'Invoice.remindOverdue', 'call', 'refused', {
      gate: 'o.domain',
      why: 'Only its Domain',
    }),
    who === 'ada' || who === 'grace' || who === 'max'
      ? v(who, 'Invoice.settle', 'call', 'refused', {
          why: 'Billed to no account of theirs',
          share: '0/2',
        })
      : v(who, 'Invoice.settle', 'call', 'unknown', {
          certainty: 'unknown',
          why: 'Billed accounts sign in; a Role cannot be one',
        }),
  ]),
]

export const whoOf = (id: string): Who | undefined => WHO.find((each) => each.id === id)
export const gateOf = (id: string): Gate | undefined => GATES.find((each) => each.id === id)
export const resourceOf = (id: string): Resource | undefined =>
  RESOURCES.find((each) => each.id === id)

/** An identity's verdict on a resource: its read for a Class, its call for a Method. */
export function verdictOf(who: string, resource: string, op?: Op): Verdict | undefined {
  const kind = resourceOf(resource)?.kind
  const asked = op ?? (kind === 'call' ? 'call' : 'read')
  return VERDICTS.find(
    (each) => each.who === who && each.resource === resource && each.op === asked,
  )
}

/** The identities an identity is a member of, at any depth: the groups and Roles it acts through. */
export function closureOf(who: string): string[] {
  const out: string[] = []
  const visit = (id: string) => {
    for (const step of STEPS)
      if (step.kind === 'member' && step.from === id && !out.includes(step.to)) {
        out.push(step.to)
        visit(step.to)
      }
  }
  visit(who)
  return out
}

/**
 * The steps from `who` to `resource` through `gate`: its memberships down to the holder of the
 * gate, the holding, and the gate's opening. Empty when no path is known: the gate admits every
 * caller, or Studio cannot tell why.
 */
export function pathOf(who: string, resource: string, gate: string): Step[] {
  const opens = STEPS.find((step) => step.from === gate && step.to === resource)
  if (!opens) return []
  const held = (id: string): Step[] | undefined => {
    const direct = STEPS.find(
      (step) => step.from === id && step.to === gate && step.kind !== 'opens',
    )
    if (direct) return [direct]
    for (const step of STEPS)
      if (step.kind === 'member' && step.from === id) {
        const rest = held(step.to)
        if (rest) return [step, ...rest]
      }
    return undefined
  }
  const way = held(who)
  return way ? [...way, opens] : []
}

/** Whether an identity reaches a resource at all: allowed or partly. */
export const reaches = (verdict: Verdict | undefined) =>
  verdict?.outcome === 'allowed' || verdict?.outcome === 'partly'
