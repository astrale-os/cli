import type { AuthorityExpr } from '@astrale-os/kernel-core/auth/authority'
import type { PolicyDefinition } from '@astrale-os/kernel-dsl/v1/language'

import { describe, expect, test } from 'bun:test'

import type { Reach } from './adapter'
import type { AccessModel, Check, Gate, Site, Thing } from './model'
import type { Leaf } from './verdicts'

import { siteKey } from './adapter'
import { policyCode } from './code'
import { GATES } from './model'
import { pathsScene } from './scene'
import { MISSING, verdictOf } from './verdicts'

const CRM = 'crm.example.test'
const cls = (name: string) => ({ origin: CRM, kind: 'class' as const, name })

const SETTLE = {
  ref: { origin: CRM, kind: 'policy', name: 'maySettleWith' },
  description: 'The payment settles this invoice, billed to the caller.',
  input: { invoice: cls('Invoice'), payment: cls('Payment') },
  expression: {
    match: {
      allOf: [
        {
          source: { kind: 'input', name: 'invoice' },
          class: cls('SettledBy'),
          target: { kind: 'input', name: 'payment' },
        },
        {
          source: { kind: 'input', name: 'invoice' },
          class: cls('BilledTo'),
          target: { kind: 'subject' },
        },
      ],
    },
  },
} as unknown as PolicyDefinition

describe('a Policy written back as code', () => {
  test('its named inputs and its pattern, in the DSL’s own words', () => {
    expect(policyCode(SETTLE, () => undefined)).toBe(
      [
        'export const maySettleWith = policy({',
        '  description: "The payment settles this invoice, billed to the caller.",',
        '  input: { invoice: Invoice, payment: Payment },',
        '  match: ({ allOf, edge, input, subject }) =>',
        '    allOf(',
        '      edge({ source: input.invoice, class: () => SettledBy, target: input.payment }),',
        '      edge({ source: input.invoice, class: () => BilledTo, target: subject }),',
        '    ),',
        '})',
      ].join('\n'),
    )
  })
})

// ── verdicts ────────────────────────────────────────────────────────────────────────────────

const ROLE = 'gate.policy.crm:policy.hasRole'
const OWN = 'gate.policy.crm:policy.mayReadTicket'
const check = (id: string, gate: string): Check => ({ id, gate, bindings: [] })
const CONDITION: AuthorityExpr = { op: 'all', predicates: [] } as unknown as AuthorityExpr
const leaves = (entries: Record<string, Leaf>) => new Map(Object.entries(entries))

describe('a verdict, in three values and a fourth that waits', () => {
  const both: Site = {
    op: 'update',
    plan: {
      kind: 'all',
      plans: [
        { kind: 'check', check: 0 },
        { kind: 'check', check: 1 },
      ],
    },
    checks: [check('a', ROLE), check('b', OWN)],
  }
  const either: Site = { ...both, plan: { ...both.plan, kind: 'any' } as Site['plan'] }

  test('a refusal decides all of a rule, even beside what is not known', () => {
    const verdict = verdictOf(
      both,
      leaves({
        a: { state: 'refused', basis: 'instance' },
        b: { state: 'unknown', missing: MISSING.canFor },
      }),
    )
    expect(verdict.state).toBe('refused')
    expect(verdict.notMatched).toEqual([ROLE])
  })

  test('what is not known stays not known, never false: any of a rule waits on it', () => {
    const verdict = verdictOf(
      either,
      leaves({
        a: { state: 'unknown', missing: MISSING.canFor },
        b: { state: 'if', residual: CONDITION },
      }),
    )
    expect(verdict.state).toBe('unknown')
    expect(verdict.missing).toBe(MISSING.canFor)
  })

  test('a condition left by one check of all of a rule is the rule’s, its way kept', () => {
    const verdict = verdictOf(
      both,
      leaves({
        a: { state: 'allowed', basis: 'engine', witness: 'agent' },
        b: { state: 'if', residual: CONDITION },
      }),
    )
    expect(verdict.state).toBe('if')
    expect(verdict.residual).toBe(CONDITION)
    expect(verdict.way.map((step) => step.gate)).toEqual([ROLE, OWN])
    expect(verdict.way[0]?.witness).toBe('agent')
  })

  test('a rule no one passes is refused by the Schema itself', () => {
    const closed: Site = { op: 'create', plan: { kind: 'gate', gate: 'closed' }, checks: [] }
    expect(verdictOf(closed, new Map())).toMatchObject({
      state: 'refused',
      basis: 'schema',
      notMatched: [GATES.closed.id],
    })
  })
})

// ── the graph around someone ────────────────────────────────────────────────────────────────

describe('the paths around someone', () => {
  const role: Gate = {
    id: ROLE,
    kind: 'policy',
    name: 'hasRole',
    key: 'crm:policy.hasRole',
    slots: [],
  }
  const own: Gate = {
    id: OWN,
    kind: 'policy',
    name: 'mayReadTicket',
    key: 'crm:policy.mayReadTicket',
    slots: [],
  }
  const ticket: Thing = {
    id: 'data.crm:class.Ticket',
    kind: 'data',
    name: 'Ticket',
    classKey: 'crm:class.Ticket',
    sites: [
      { op: 'read', plan: { kind: 'check', check: 0 }, checks: [check('r', OWN)] },
      { op: 'create', plan: { kind: 'gate', gate: 'closed' }, checks: [] },
      { op: 'update', plan: { kind: 'check', check: 0 }, checks: [check('u', ROLE)] },
    ],
  }
  const model: AccessModel = {
    origin: 'crm',
    things: [ticket],
    gates: new Map([...Object.values(GATES), role, own].map((gate) => [gate.id, gate])),
    definitions: new Map(),
    names: new Map(),
  }
  const grace: Reach = {
    who: { id: 'grace', name: 'Grace Hopper', kind: 'person', signsIn: true },
    through: [
      {
        id: 'support',
        name: 'Support',
        kind: 'group',
        classKey: 'g',
        from: 'grace',
        joined: 'extends',
      },
      {
        id: 'agent',
        name: 'Support agent',
        kind: 'role',
        classKey: 'r',
        from: 'support',
        joined: 'extends',
      },
    ],
    leaves: new Map(),
    verdicts: new Map([
      [
        siteKey(ticket.id, 'read'),
        { state: 'if', basis: 'engine', residual: CONDITION, way: [{ gate: OWN }], notMatched: [] },
      ],
      [
        siteKey(ticket.id, 'create'),
        { state: 'refused', basis: 'schema', way: [], notMatched: [GATES.closed.id] },
      ],
      [
        siteKey(ticket.id, 'update'),
        {
          state: 'allowed',
          basis: 'engine',
          way: [{ gate: ROLE, witness: 'agent' }],
          notMatched: [],
        },
      ],
    ]),
  }
  const { scene, ways } = pathsScene({
    model,
    pivot: { kind: 'who', id: 'grace' },
    reaches: [grace],
  })
  const ids = scene.nodes.map((node) => node.id)
  const link = (id: string) => scene.links.find((each) => each.id === id)

  test('the way to what she reaches walks the identities she acts through to the one holding it', () => {
    expect(link('step.who.grace>via.support')?.label).toBe('acts as')
    expect(link('step.via.support>via.agent')?.label).toBe('acts as')
    expect(link(`step.via.agent>${ROLE}`)?.label).toBe('matches')
    expect(ways.get(ticket.id)).toEqual(
      expect.arrayContaining(['via.support', 'via.agent', ROLE, `step.via.agent>${ROLE}`]),
    )
  })

  test('a condition is written on the step that reads it', () => {
    expect(link(`step.who.grace>${OWN}`)?.label).toBe('may match')
    expect(link(`step.${OWN}>${ticket.id}`)?.label).toMatch(/^read if /)
  })

  test('what no one but the root passes says nothing of her', () => {
    expect(ids).not.toContain(GATES.closed.id)
    const badges = scene.nodes
      .find((node) => node.id === ticket.id)
      ?.badges?.map((each) => each.label)
    expect(badges).toEqual(['reads if', 'updates'])
  })
})

// ── the steps a way takes ───────────────────────────────────────────────────────────────────

describe('the steps every way drawn shares', () => {
  const role: Gate = {
    id: ROLE,
    kind: 'policy',
    name: 'hasRole',
    key: 'crm:policy.hasRole',
    slots: [],
  }
  const own: Gate = {
    id: OWN,
    kind: 'policy',
    name: 'mayReadTicket',
    key: 'crm:policy.mayReadTicket',
    slots: [],
  }
  const site = (op: Site['op'], gate: string, id: string): Site => ({
    op,
    plan: { kind: 'check', check: 0 },
    checks: [check(id, gate)],
  })
  const ticket: Thing = {
    id: 'data.crm:class.Ticket',
    kind: 'data',
    name: 'Ticket',
    classKey: 'crm:class.Ticket',
    sites: [
      site('read', OWN, 'r'),
      site('traverse', OWN, 't'),
      // not known first, decided after: the step into the gate says the match all the same
      site('delete', ROLE, 'd'),
      site('update', ROLE, 'u'),
    ],
  }
  const lobby: Thing = {
    id: 'data.crm:class.Lobby',
    kind: 'data',
    name: 'Lobby',
    classKey: 'crm:class.Lobby',
    sites: [{ op: 'read', plan: { kind: 'gate', gate: 'open' }, checks: [] }],
  }
  const model: AccessModel = {
    origin: 'crm',
    things: [ticket, lobby],
    gates: new Map([...Object.values(GATES), role, own].map((gate) => [gate.id, gate])),
    definitions: new Map(),
    names: new Map(),
  }
  const support: Reach = {
    who: { id: 'support', name: 'Support', kind: 'group' },
    through: [],
    leaves: new Map(),
    verdicts: new Map([
      [
        siteKey(ticket.id, 'read'),
        { state: 'if', basis: 'engine', residual: CONDITION, way: [{ gate: OWN }], notMatched: [] },
      ],
      [
        siteKey(ticket.id, 'traverse'),
        { state: 'if', basis: 'engine', residual: CONDITION, way: [{ gate: OWN }], notMatched: [] },
      ],
      [
        siteKey(ticket.id, 'delete'),
        {
          state: 'unknown',
          basis: 'engine',
          way: [{ gate: ROLE }],
          notMatched: [],
          missing: MISSING.canFor,
        },
      ],
      [
        siteKey(ticket.id, 'update'),
        { state: 'allowed', basis: 'engine', way: [{ gate: ROLE }], notMatched: [] },
      ],
      [
        siteKey(lobby.id, 'read'),
        { state: 'allowed', basis: 'schema', way: [{ gate: GATES.open.id }], notMatched: [] },
      ],
    ]),
  }

  test('one condition is said once, after every operation it holds for', () => {
    const { scene } = pathsScene({
      model,
      pivot: { kind: 'who', id: 'support' },
      reaches: [support],
    })
    const label = scene.links.find((each) => each.id === `step.${OWN}>${ticket.id}`)?.label
    expect(label).toStartWith('read and traverse if ')
    expect(label).not.toContain(' · ')
  })

  test('a step into a gate says the best of the ways it carries, whatever came first', () => {
    const { scene } = pathsScene({
      model,
      pivot: { kind: 'who', id: 'support' },
      reaches: [support],
    })
    const into = scene.links.find((each) => each.id === `step.who.support>${ROLE}`)
    expect(into?.label).toBe('matches')
    expect(into?.dashed).toBeUndefined()
    expect(scene.links.find((each) => each.id === `step.${ROLE}>${ticket.id}`)?.label).toBe(
      'update · delete: can’t tell yet',
    )
  })

  test('on a card, what is not known is one short badge, which and why on hover', () => {
    const { scene } = pathsScene({
      model,
      pivot: { kind: 'thing', id: ticket.id },
      reaches: [support],
    })
    const badges = scene.nodes.find((each) => each.id === 'who.support')?.badges
    expect(badges?.map((each) => each.label)).toEqual([
      'reads if',
      'traverses if',
      'updates',
      'can’t tell yet',
    ])
    expect(badges?.at(-1)?.title).toStartWith('delete: ')
  })

  test('around a gate anyone passes, no one is drawn as not matched', () => {
    const { scene } = pathsScene({
      model,
      pivot: { kind: 'gate', id: GATES.open.id },
      reaches: [support],
    })
    const node = scene.nodes.find((each) => each.id === 'who.support')
    expect(node?.absent).toBeUndefined()
    expect(node?.badges?.map((each) => each.label)).toEqual(['matches'])
  })
})
