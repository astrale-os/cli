/**
 * Live Access's verdicts: read and traverse are the instance's own answers to the identity; a call
 * is its Method's Policy, each check decided by the Kernel, and what neither can tell stays unknown.
 */
import type { IrClass, IrMethod, StudioSchemaBundle } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import {
  callPlans,
  callVerdict,
  classOf,
  reachVerdicts,
  readVerdict,
  rootCallVerdict,
  shareVerdict,
} from './access-model'

const ORIGIN = 'desk'
const policy = (name: string) => ({ origin: ORIGIN, kind: 'policy', name })
const check = (name: string, object: unknown) => ({ check: policy(name), object })
const SELF = { kind: 'self' }

const method = (input: Partial<IrMethod>): IrMethod =>
  ({
    name: 'm',
    input: {},
    output: {},
    static: false,
    abstract: false,
    executable: true,
    ...input,
  }) as IrMethod

const ref = (origin: string, name: string) => ({ origin, kind: 'class' as const, name })

const cls = (
  name: string,
  methods: Record<string, IrMethod>,
  parents: ReturnType<typeof ref>[] = [],
): IrClass =>
  ({
    type: 'node',
    name,
    origin: ORIGIN,
    ref: ref(ORIGIN, name),
    properties: {},
    methods,
    extends: parents.map((parent) => parent.name),
    extendsRefs: parents,
  }) as IrClass

const bundleOf = (
  classes: Record<string, IrClass>,
  imported: Record<string, IrClass> = {},
): StudioSchemaBundle =>
  ({
    ir: { domain: ORIGIN, classes, importedClassesByKey: imported },
  }) as unknown as StudioSchemaBundle

test('a Class’s share: all, some or none of its Nodes, and nothing to say of an empty one', () => {
  const all = { value: 12, more: false }
  expect(shareVerdict({ value: 0, more: false }, { value: 0, more: false })).toBeUndefined()
  expect(shareVerdict(all, { value: 0, more: false })?.outcome).toBe('refused')
  expect(shareVerdict(all, all)?.outcome).toBe('allowed')
  expect(shareVerdict(all, { value: 5, more: false })).toEqual({
    outcome: 'partly',
    basis: 'kernel',
    why: 'Reads 5 of 12',
  })
  // both counts stopped before the end: whether it reads them all is not known
  const many = { value: 1000, more: true }
  expect(shareVerdict(many, many)).toEqual({
    outcome: 'unknown',
    basis: 'kernel',
    why: 'Reads 1,000+ of 1,000+',
  })
  expect(shareVerdict(many, { value: 1000, more: false })).toMatchObject({
    outcome: 'partly',
    why: 'Reads 1,000 of 1,000+',
  })
})

test('a Node read whole, in part, not at all, or not answered', () => {
  const seen = {
    nodes: {
      n1: { withheld: [] },
      n2: { withheld: ['email', 'phone'] },
    },
    complete: true,
  }
  expect(readVerdict(seen, 'n1').outcome).toBe('allowed')
  expect(readVerdict(seen, 'n2')).toEqual({
    outcome: 'partly',
    basis: 'kernel',
    why: '2 values withheld',
  })
  expect(readVerdict(seen, 'n3').outcome).toBe('refused')
  expect(readVerdict({ ...seen, complete: false }, 'n3').outcome).toBe('unknown')
})

test('reach, per relationship the root reaches by: an empty or undeclared one is left out', () => {
  const all = [
    { value: 4, more: false },
    { value: 0, more: false },
    null,
    { value: 2, more: false },
  ]
  const seen = [
    { value: 4, more: false },
    { value: 0, more: false },
    null,
    { value: 0, more: false },
  ]
  expect(reachVerdicts(all, seen).map(({ step, verdict }) => [step, verdict.outcome])).toEqual([
    [0, 'allowed'],
    [3, 'refused'],
  ])
  // a Node the identity cannot read reaches nothing from it
  expect(reachVerdicts(all, null).map(({ verdict }) => [verdict.outcome, verdict.why])).toEqual([
    ['refused', 'Reaches none of 4'],
    ['refused', 'Reaches none of 2'],
  ])
  expect(reachVerdicts(null, seen)).toEqual([])
  expect(
    reachVerdicts([{ value: 3, more: false }], [{ value: 1, more: false }])[0]!.verdict.why,
  ).toBe('Reaches 1 of 3')
  // both counts stopped before the end: not known
  const many = { value: 1000, more: true }
  expect(reachVerdicts([many], [many])[0]!.verdict).toEqual({
    outcome: 'unknown',
    basis: 'kernel',
    why: 'Reaches 1,000+ of 1,000+',
  })
})

test('what the Schema alone settles is read from it, not confirmed by the instance', () => {
  const ticket = cls('Ticket', {
    open: method({ auth: 'anonymous', policy: check('Staff', SELF) }),
    note: method({ auth: 'authenticated' }),
    close: method({}),
    view: method({ policy: true }),
  })
  const { plans, checks } = callPlans(undefined, ticket, 'n1')
  expect(checks).toEqual([])
  expect(plans.map((plan) => [plan.name, callVerdict(plan, [])])).toEqual([
    ['close', { outcome: 'refused', basis: 'schema', why: 'Only its Domain may call it' }],
    ['note', { outcome: 'allowed', basis: 'schema', why: 'Any signed-in identity may call it' }],
    ['open', { outcome: 'allowed', basis: 'schema', why: 'Anyone may call it' }],
    ['view', { outcome: 'allowed', basis: 'schema', why: 'Its Policy admits every caller' }],
  ])
})

test('the root may call every Method, its Policy whatever it says: the Kernel admits it first', () => {
  const ticket = cls('Ticket', {
    open: method({ auth: 'anonymous' }),
    close: method({}),
    settle: method({ policy: check('Staff', SELF) }),
    shut: method({ policy: false }),
  })
  const { plans } = callPlans(undefined, ticket, 'n1')
  const root = {
    outcome: 'allowed',
    basis: 'kernel',
    why: 'The root may call every Method',
  } as const
  expect(plans.map((plan) => [plan.name, rootCallVerdict(plan)])).toEqual([
    ['close', root],
    ['open', { outcome: 'allowed', basis: 'schema', why: 'Anyone may call it' }],
    ['settle', root],
    ['shut', root],
  ])
})

test('a Policy’s checks are asked of the Kernel once each, and combined as the Policy says', () => {
  const desk = { kind: 'ref', ref: { origin: ORIGIN, kind: 'class', name: 'Desk', extra: 1 } }
  const ticket = cls('Ticket', {
    assign: method({ policy: { allOf: [check('Staff', SELF), check('Lead', desk)] } }),
    reopen: method({ policy: { anyOf: [check('Staff', SELF), check('Owner', SELF)] } }),
    tag: method({ policy: check('Staff', SELF) }),
    share: method({ policy: { check: policy('Share'), input: { from: SELF, to: desk } } }),
  })
  const { plans, checks } = callPlans(undefined, ticket, 'n1')
  expect(checks).toEqual([
    { policy: policy('Staff'), object: 'n1' },
    { policy: policy('Lead'), object: { origin: ORIGIN, kind: 'class', name: 'Desk' } },
    { policy: policy('Owner'), object: 'n1' },
    {
      policy: policy('Share'),
      input: { from: 'n1', to: { origin: ORIGIN, kind: 'class', name: 'Desk' } },
    },
  ])
  const verdicts = (answers: boolean[]) =>
    Object.fromEntries(plans.map((plan) => [plan.name, callVerdict(plan, answers).outcome]))
  expect(verdicts([true, false, false, true])).toEqual({
    assign: 'refused',
    reopen: 'allowed',
    share: 'allowed',
    tag: 'allowed',
  })
  expect(verdicts([false, true, true, false])).toEqual({
    assign: 'refused',
    reopen: 'allowed',
    share: 'refused',
    tag: 'refused',
  })
  expect(callVerdict(plans[0]!, [true, true]).basis).toBe('kernel')
  // a batch the instance did not answer decides nothing
  expect(callVerdict(plans[0]!, []).outcome).toBe('unknown')
})

test('what cannot be known before a call stays unknown, unless the rest already decides it', () => {
  const input = { kind: 'input', path: ['assignee'] }
  const ticket = cls('Ticket', {
    give: method({ policy: check('Owner', input) }),
    swap: method({ policy: { sameNode: [SELF, input] } }),
    either: method({ policy: { anyOf: [check('Owner', input), check('Staff', SELF)] } }),
    both: method({ policy: { allOf: [check('Owner', input), check('Staff', SELF)] } }),
    create: method({ static: true, policy: check('Staff', SELF) }),
  })
  const { plans, checks } = callPlans(undefined, ticket, 'n1')
  expect(checks).toEqual([{ policy: policy('Staff'), object: 'n1' }])
  const verdicts = (answers: boolean[]) =>
    Object.fromEntries(
      plans.map((plan) => {
        const verdict = callVerdict(plan, answers)
        return [plan.name, `${verdict.outcome} (${verdict.why})`]
      }),
    )
  expect(verdicts([true])).toEqual({
    both: 'unknown (Depends on what it is called with)',
    create: 'unknown (Checked on the Class itself, which Access does not ask)',
    either: 'allowed (Its Policy admits them)',
    give: 'unknown (Depends on what it is called with)',
    swap: 'unknown (Depends on what it is called with)',
  })
  expect(verdicts([false])).toMatchObject({
    both: 'refused (Its Policy refuses them)',
    either: 'unknown (Depends on what it is called with)',
  })
  // a rule that asks the Kernel nothing is the Schema’s word alone
  expect(
    callVerdict(
      plans.find((plan) => plan.name === 'give')!,
      [],
    ).basis,
  ).toBe('schema')
})

test('a Node’s Methods include its ancestors’, an imported one’s too, its own first', () => {
  const base = cls('Base', {
    archive: method({ policy: true }),
    tag: method({}),
  })
  const shared = { ...cls('Shared', { share: method({ auth: 'authenticated' }) }), origin: 'lib' }
  // the Kernel's own Methods are every Identity's: not the Domain's to say
  const identity = {
    ...cls('Identity', { whoami: method({ static: true, auth: 'authenticated' }) }),
    origin: 'kernel.astrale.ai',
  }
  const ticket = cls('Ticket', { tag: method({ policy: true }) }, [
    ref(ORIGIN, 'Base'),
    ref('lib', 'Shared'),
    ref('kernel.astrale.ai', 'Identity'),
  ])
  const bundle = bundleOf(
    { Base: base, Ticket: ticket },
    { 'lib:class.Shared': shared, 'kernel.astrale.ai:class.Identity': identity },
  )
  const { plans } = callPlans(bundle, ticket, 'n1')
  expect(plans.map((plan) => [plan.name, callVerdict(plan, []).outcome])).toEqual([
    ['archive', 'allowed'],
    ['share', 'allowed'],
    ['tag', 'allowed'],
  ])
  expect(classOf(bundle, 'desk:class.Ticket')).toBe(ticket)
  expect(classOf(bundle, 'lib:class.Shared')).toBe(shared)
  expect(classOf(bundle, 'desk:class.Other')).toBeUndefined()
  expect(classOf(undefined, 'desk:class.Ticket')).toBeUndefined()
})
