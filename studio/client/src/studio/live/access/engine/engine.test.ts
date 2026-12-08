import { describe, expect, test } from 'bun:test'

import type {
  AuthorityExpr,
  PolicyDefinition,
  PolicyPatternExpression,
  PolicyPatternTerm,
  PolicyVariable,
} from './language'

import { authority } from './language'
import { lowerPolicy, lowerRule, policyKey } from './lower'
import { classKey, type Facts, residualOf } from './residual'
import { conditionWords } from './words'

const CRM = 'crm.example.test'
const cls = (name: string, origin = CRM) => ({ origin, kind: 'class' as const, name })
const policyRef = (name: string) => ({ origin: CRM, kind: 'policy' as const, name })
const AGENT = { origin: CRM, kind: 'core' as const, name: 'agent' }

const DEFINITIONS: Record<string, PolicyDefinition> = Object.fromEntries(
  (
    [
      {
        ref: policyRef('mayReadTicket'),
        expression: {
          match: {
            source: { kind: 'object' },
            class: cls('RaisedBy'),
            target: { kind: 'subject' },
          },
        },
      },
      {
        ref: policyRef('hasRole'),
        input: { object: cls('Role', 'kernel.astrale.ai') },
        expression: {
          match: {
            sameNode: { left: { kind: 'subject' }, right: { kind: 'input', name: 'object' } },
          },
        },
      },
      {
        ref: policyRef('maySettleWith'),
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
      },
    ] as unknown as PolicyDefinition[]
  ).map((definition) => [policyKey(definition.ref), definition]),
)
const definitions = (key: string) => DEFINITIONS[key]

const USER = cls('User', 'shell.astrale.ai')
const GROUP = cls('Group', 'shell.astrale.ai')
const ROLE = cls('Role')
const EXTENDS = 'kernel.astrale.ai:class.extends_with'
const none = new Map([
  [EXTENDS, []],
  ['kernel.astrale.ai:class.constrained_by', []],
  ['kernel.astrale.ai:class.excluded_from', []],
])
const composed = (...ids: string[]) => new Map([...none, [EXTENDS, ids]])

/** Ada alone; Grace of Support, which acts as the agent Role. */
const FACTS: Facts = {
  nodes: new Map([
    ['ada', USER],
    ['grace', USER],
    ['support', GROUP],
    ['agent', ROLE],
  ]),
  out: new Map([
    ['ada', none],
    ['grace', composed('support')],
    ['support', composed('agent')],
    ['agent', none],
  ]),
  paths: new Map([[authority.termPath({ kind: 'core', ref: AGENT }).raw, ['agent']]]),
}

describe('the Access engine', () => {
  test('a rule on the Node it is about stays a condition on it', () => {
    const rule = lowerRule(definitions, policyRef('mayReadTicket'))
    const residual = residualOf(rule, 'ada', FACTS)
    expect('residual' in residual && residual.inputs).toEqual(['object'])
    if (!('residual' in residual)) throw new Error('decided')
    expect(conditionWords(residual.residual, { object: 'Ticket' })).toBe(
      'if the Ticket is raised by them',
    )
  })

  test('a Role held through a group is decided on the composition read as root', () => {
    const rule = lowerRule(definitions, {
      check: policyRef('hasRole'),
      object: { kind: 'ref', ref: AGENT },
    } as never)
    expect(residualOf(rule, 'grace', FACTS)).toEqual({ decided: true })
    expect(residualOf(rule, 'ada', FACTS)).toEqual({ decided: false })
  })

  test('what Live did not read is never taken for false', () => {
    const rule = lowerRule(definitions, {
      check: policyRef('hasRole'),
      object: { kind: 'ref', ref: AGENT },
    } as never)
    const unread: Facts = { ...FACTS, paths: new Map() }
    const residual = residualOf(rule, 'grace', unread)
    expect('residual' in residual).toBe(true)
    if (!('residual' in residual)) throw new Error('decided')
    expect(conditionWords(residual.residual)).toBe('if they act as agent')
  })

  test('a Policy of two named inputs reads both, together', () => {
    const rule = lowerRule(definitions, {
      check: policyRef('maySettleWith'),
      input: {
        invoice: { kind: 'input', field: 'invoice' },
        payment: { kind: 'input', field: 'payment' },
      },
    } as never)
    const residual = residualOf(rule, 'ada', FACTS)
    if (!('residual' in residual)) throw new Error('decided')
    expect(residual.inputs).toEqual(['input:invoice', 'input:payment'])
    expect(conditionWords(residual.residual)).toBe(
      'if the invoice is settled by the payment and the invoice is billed to them',
    )
  })

  test('a relationship says only what its ends do not', () => {
    const told = {
      op: 'all',
      predicates: [
        {
          op: 'related',
          source: { kind: 'input', input: 'object' },
          via: [cls('entry_told_to')],
          target: { kind: 'subject' },
        },
        {
          op: 'exists',
          nodes: [{ id: 0, kind: 'classes', classes: [cls('ReleaseNote')] }],
          where: {
            op: 'related',
            source: { kind: 'local', id: 0 },
            via: [cls('release_note_includes_entry')],
            target: { kind: 'input', input: 'object' },
          },
        },
      ],
    } as unknown as AuthorityExpr
    expect(conditionWords(told, { object: 'Entry' })).toBe(
      'if the Entry is told to them and a ReleaseNote includes the Entry',
    )
  })

  test('a Policy alone keeps its own inputs', () => {
    const residual = residualOf(
      lowerPolicy(definitions, policyRef('maySettleWith')),
      undefined,
      FACTS,
    )
    if (!('residual' in residual)) throw new Error('decided')
    expect(residual.inputs).toEqual(['input:invoice', 'input:payment'])
    expect(classKey(ROLE)).toBe(`${CRM}:class.Role`)
  })

  test('the pattern types read off the SDK’s PolicyDefinition hold what a Policy stores', () => {
    // each would be `never`, and each literal refused, if the SDK's shape moved under them
    const variable: PolicyVariable = { variable: { kind: 'variable', id: 0 }, class: cls('Ticket') }
    const term: PolicyPatternTerm = { kind: 'input', name: 'invoice' }
    const pattern: PolicyPatternExpression = {
      exists: {
        nodes: [variable],
        where: { source: term, class: cls('RaisedBy'), target: { kind: 'variable', id: 0 } },
      },
    }
    const probe: PolicyDefinition = {
      ref: policyRef('probe'),
      input: { invoice: cls('Invoice') },
      expression: { match: pattern },
    }
    const lowered = lowerPolicy(
      (key) => (key === policyKey(probe.ref) ? probe : undefined),
      probe.ref,
    )
    expect(lowered.op).toBe('exists')
  })
})
