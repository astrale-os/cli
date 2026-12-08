/**
 * What the installed Schema says of access, before anyone is asked: the things there are to reach
 * (Data, its Classes; Calls, their Methods and the Domain's functions), the gates that let someone
 * in (a Policy, with its named slots; anyone; anyone signed in; no one), and at each site (a
 * Class's operation, a call) the plan its rule makes of its checks.
 *
 * A rule is read from the Policy documents of the Bundle the instance runs (`catalogueOf`), and
 * each of its checks lowered to the Kernel's language (`engine/lower.ts`), to be decided later as
 * someone: by the instance when it can, by the engine on what the root reads, or left a condition.
 */

import type { AuthorityExpr } from '@astrale-os/kernel-core/auth/authority'
import type { PolicyRef } from '@astrale-os/kernel-dsl/v1/addressing'
import type { PolicyCheckObject, PolicyDefinition } from '@astrale-os/kernel-dsl/v1/language'
import type { PolicyDocument } from '@astrale-os/visual'
import type { LivePolicyCheck, LiveRef } from '@shared/contracts/live'
import type { IrCallable, StudioSchemaBundle } from '@shared/contracts/schema'

import { bundleOf, catalogueOf } from '../../rules/catalogue'
import { lowerRule, policyKey, type StoredRule, Unlowered } from './engine/lower'
import { spaced } from './engine/words'

export type DataOp = 'read' | 'traverse' | 'create' | 'update' | 'delete'
export type Op = DataOp | 'call'

/** What a gate is: a Policy; or what the Schema alone settles. */
export type GateKind = 'policy' | 'open' | 'signed-in' | 'closed' | 'root'

/** A named input of a Policy, and the Class it takes. */
export interface Slot {
  readonly name: string
  readonly classKey: string
  readonly className: string
}

export interface Gate {
  /** `gate.<kind>`, a Policy's `gate.policy.<key>` */
  readonly id: string
  readonly kind: GateKind
  readonly name: string
  readonly description?: string
  /** a Policy's key, `<origin>:policy.<name>` */
  readonly key?: string
  /** a Policy's named inputs; `object` when it reads the Node it is checked on, unnamed */
  readonly slots: readonly Slot[]
  readonly definition?: PolicyDefinition
}

export const GATES: Readonly<Record<Exclude<GateKind, 'policy'>, Gate>> = {
  open: { id: 'gate.open', kind: 'open', name: 'Anyone', slots: [] },
  'signed-in': { id: 'gate.signed-in', kind: 'signed-in', name: 'Signed in', slots: [] },
  closed: { id: 'gate.closed', kind: 'closed', name: 'No one', slots: [] },
  root: { id: 'gate.root', kind: 'root', name: 'Root', slots: [] },
}

export const policyGateId = (key: string) => `gate.policy.${key}`

/** One check of a rule: a Policy, and what it binds each of its slots to. */
export interface Check {
  readonly id: string
  /** the gate it passes: its Policy's; none for a check of two Nodes alike (`sameNode`) */
  readonly gate?: string
  /** each slot, and what fills it, in words: `object` ← `agent` */
  readonly bindings: readonly { readonly slot: string; readonly to: string }[]
  /** its Policy, lowered with those bindings; none when Access cannot read it */
  readonly rule?: AuthorityExpr
  readonly unread?: string
  /** the check as `Identity.can` decides it: when every slot is filled by a fixed reference */
  readonly ask?: LivePolicyCheck
}

/** How a site's rule combines its checks. */
export type Plan =
  | { readonly kind: 'gate'; readonly gate: Exclude<GateKind, 'policy'> }
  | { readonly kind: 'check'; readonly check: number }
  | { readonly kind: 'all' | 'any'; readonly plans: readonly Plan[] }

export interface Site {
  readonly op: Op
  readonly plan: Plan
  readonly checks: readonly Check[]
}

export interface Thing {
  /** `data.<class key>`, `call.<class key>.<method>`, `call.function.<name>` */
  readonly id: string
  readonly kind: 'data' | 'call'
  readonly name: string
  /** a Method's Class */
  readonly owner?: string
  /** a Class's key; a Method's, its Class's */
  readonly classKey?: string
  readonly static?: boolean
  readonly icon?: string
  readonly description?: string
  /** by operation, in `OPS` order */
  readonly sites: readonly Site[]
}

export interface AccessModel {
  readonly origin: string
  readonly things: readonly Thing[]
  readonly gates: ReadonlyMap<string, Gate>
  /** each Policy's definition, by key */
  readonly definitions: ReadonlyMap<string, PolicyDefinition>
  /** a Class's, a Policy's, a constant's name by its key */
  readonly names: ReadonlyMap<string, string>
  /** why no rule could be read, when none could */
  readonly unread?: string
}

export const OPS: readonly Op[] = ['read', 'traverse', 'create', 'update', 'delete', 'call']

export const dataId = (classKey: string) => `data.${classKey}`

const classKeyOf = (ref: { origin: string; name: string }) => `${ref.origin}:class.${ref.name}`

/** Each Policy definition a value carries, by key. */
function collectDefinitions(
  documents: readonly PolicyDocument[],
  root: { policies?: Record<string, PolicyDefinition> } | undefined,
): Map<string, PolicyDefinition> {
  const found = new Map<string, PolicyDefinition>()
  for (const definition of Object.values(root?.policies ?? {}))
    found.set(policyKey(definition.ref), definition)
  for (const document of documents)
    for (const [key, definition] of Object.entries(document.policies)) found.set(key, definition)
  return found
}

/** Whether a rule reads the Node it is checked on, unnamed: its `object`. */
const readsObject = (definition: PolicyDefinition) =>
  JSON.stringify(definition.expression).includes('"kind":"object"')

function slotsOf(definition: PolicyDefinition, names: ReadonlyMap<string, string>): Slot[] {
  const declared = Object.entries(definition.input ?? {}).map(([name, ref]) => ({
    name,
    classKey: classKeyOf(ref),
    className: names.get(classKeyOf(ref)) ?? ref.name,
  }))
  if (declared.length > 0) return declared
  return readsObject(definition) ? [{ name: 'object', classKey: '', className: '' }] : []
}

/** A check's binding, in words, and as the Kernel's `can` takes it when it is fixed. */
function filled(object: PolicyCheckObject, names: ReadonlyMap<string, string>) {
  if (object.kind === 'self') return { words: 'it' }
  if (object.kind === 'input') return { words: spaced(object.field) }
  const ref = object.ref as { origin: string; kind: string; name: string }
  const live: LiveRef = { origin: ref.origin, kind: ref.kind, name: ref.name }
  return { words: names.get(policyKey(ref)) ?? ref.name, ref: live }
}

/** The plan of a stored rule, each check it makes added to `checks`. */
function planOf(
  rule: StoredRule | undefined,
  at: string,
  checks: Check[],
  definitions: ReadonlyMap<string, PolicyDefinition>,
  names: ReadonlyMap<string, string>,
): Plan {
  if (rule === undefined || rule === false) return { kind: 'gate', gate: 'closed' }
  if (rule === true) return { kind: 'gate', gate: 'open' }
  if ('allOf' in rule || 'anyOf' in rule) {
    const parts = 'allOf' in rule ? rule.allOf : rule.anyOf
    return {
      kind: 'allOf' in rule ? 'all' : 'any',
      plans: parts.map((each) => planOf(each, at, checks, definitions, names)),
    }
  }
  const lower = (leaf: StoredRule) => {
    try {
      return { rule: lowerRule((key) => definitions.get(key), leaf) }
    } catch (error) {
      if (!(error instanceof Unlowered)) throw error
      return { unread: error.message }
    }
  }
  const id = `${at}#${checks.length}`
  if ('sameNode' in rule) {
    const left = filled(rule.sameNode.left, names)
    const right = filled(rule.sameNode.right, names)
    checks.push({
      id,
      bindings: [
        { slot: 'left', to: left.words },
        { slot: 'right', to: right.words },
      ],
      ...lower(rule),
    })
    return { kind: 'check', check: checks.length - 1 }
  }
  const policy: PolicyRef = 'check' in rule ? rule.check : rule
  const given: Record<string, PolicyCheckObject> =
    'check' in rule
      ? 'object' in rule
        ? { object: rule.object }
        : rule.input
      : { object: { kind: 'self' } }
  const bound = Object.entries(given).map(([slot, object]) => ({ slot, ...filled(object, names) }))
  const fixed = bound.every((each) => each.ref !== undefined)
  const live = { origin: policy.origin, kind: policy.kind, name: policy.name }
  const ask: LivePolicyCheck | undefined = !fixed
    ? undefined
    : 'check' in rule && 'input' in rule
      ? { policy: live, input: Object.fromEntries(bound.map((each) => [each.slot, each.ref!])) }
      : { policy: live, object: bound[0]!.ref! }
  checks.push({
    id,
    gate: policyGateId(policyKey(policy)),
    bindings: bound.map(({ slot, words }) => ({ slot, to: words })),
    ...lower(rule),
    ...(ask ? { ask } : {}),
  })
  return { kind: 'check', check: checks.length - 1 }
}

/** What the Schema alone says of a callable with no rule of its own to read. */
function callablePlan(callable: IrCallable): Plan | undefined {
  if (callable.auth === 'anonymous') return { kind: 'gate', gate: 'open' }
  if (callable.auth === 'authenticated') return { kind: 'gate', gate: 'signed-in' }
  return undefined
}

/** The access model of the Schema a bundle carries, as the instance runs it. */
export function accessModel(bundle: StudioSchemaBundle): AccessModel {
  const ir = bundle.ir
  const origin = ir?.domain ?? ''
  const catalogue = catalogueOf(bundle)
  const documents = catalogue.status === 'read' ? catalogue.uses.map((use) => use.document) : []
  const root = bundleOf(bundle)?.root as { policies?: Record<string, PolicyDefinition> } | undefined
  const definitions = collectDefinitions(documents, root)

  const names = new Map<string, string>()
  for (const cls of [
    ...Object.values(ir?.classes ?? {}),
    ...Object.values(ir?.importedClassesByKey ?? {}),
  ])
    names.set(classKeyOf(cls), cls.name)
  for (const document of documents)
    for (const [key, constant] of Object.entries(document.core ?? {}))
      names.set(key, constant.name ?? key.slice(key.lastIndexOf('.') + 1))
  for (const key of definitions.keys()) names.set(key, key.slice(key.lastIndexOf('.') + 1))

  const gates = new Map<string, Gate>(Object.values(GATES).map((gate) => [gate.id, gate]))
  for (const [key, definition] of definitions)
    gates.set(policyGateId(key), {
      id: policyGateId(key),
      kind: 'policy',
      name: definition.ref.name,
      key,
      slots: slotsOf(definition, names),
      definition,
      ...(definition.description ? { description: definition.description } : {}),
    })

  // each use's stored rule, by the site it sits on
  const rules = new Map<string, StoredRule | undefined>()
  for (const { use } of documents) {
    if (use.kind === 'slot')
      rules.set(`${dataId(classKeyOf(use.class))}#${use.operation}`, use.rule)
    else if (use.kind === 'method')
      rules.set(`call.${classKeyOf(use.class)}.${use.method}#call`, use.rule)
    else if (use.kind === 'function') rules.set(`call.function.${use.function.name}#call`, use.rule)
  }
  const siteOf = (thing: string, op: Op, fallback?: Plan): Site | undefined => {
    const at = `${thing}#${op}`
    if (!rules.has(at) && fallback === undefined) return undefined
    const checks: Check[] = []
    const plan = rules.has(at) ? planOf(rules.get(at), at, checks, definitions, names) : fallback!
    return { op, plan, checks }
  }

  const things: Thing[] = []
  const calls: Thing[] = []
  for (const cls of Object.values(ir?.classes ?? {})) {
    if (cls.type !== 'node') continue
    const key = classKeyOf(cls)
    const sites = (['read', 'traverse', 'create', 'update', 'delete'] as const).flatMap(
      (op) => siteOf(dataId(key), op) ?? [],
    )
    things.push({
      id: dataId(key),
      kind: 'data',
      name: cls.name,
      classKey: key,
      ...(cls.icon ? { icon: cls.icon } : {}),
      ...(cls.description ? { description: cls.description } : {}),
      sites,
    })
    for (const [name, method] of Object.entries(cls.methods)) {
      const id = `call.${key}.${name}`
      const site = siteOf(id, 'call', callablePlan(method) ?? { kind: 'gate', gate: 'closed' })!
      calls.push({
        id,
        kind: 'call',
        name,
        owner: cls.name,
        classKey: key,
        static: method.static,
        ...(method.description ? { description: method.description } : {}),
        sites: [site],
      })
    }
  }
  for (const [name, fn] of Object.entries(ir?.functions ?? {})) {
    const id = `call.function.${name}`
    calls.push({
      id,
      kind: 'call',
      name,
      ...(fn.description ? { description: fn.description } : {}),
      sites: [siteOf(id, 'call', callablePlan(fn) ?? { kind: 'gate', gate: 'closed' })!],
    })
  }
  return {
    origin,
    things: [...things, ...calls],
    gates,
    definitions,
    names,
    ...(catalogue.status === 'unread' ? { unread: catalogue.reason } : {}),
  }
}

/** The gates a plan passes through, in order, each once. */
export function gatesOf(site: Site): string[] {
  const found = new Set<string>()
  const visit = (plan: Plan) => {
    if (plan.kind === 'gate') found.add(GATES[plan.gate].id)
    else if (plan.kind === 'check') {
      const gate = site.checks[plan.check]?.gate
      if (gate) found.add(gate)
    } else plan.plans.forEach(visit)
  }
  visit(site.plan)
  return [...found]
}
