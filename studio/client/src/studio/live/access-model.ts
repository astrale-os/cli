/**
 * Live Access's verdicts: what an identity may read, traverse and call on an instance's Nodes.
 *
 * - Read and traverse are the instance's own answers to that identity (`kernel`): which Nodes it
 *   reads and which values are withheld from it, and how many Nodes it reaches from one along each
 *   relationship, set beside what the instance's root reads and reaches.
 * - Call is the Method's Policy from the installed Schema, each of its checks decided by the
 *   Kernel as that identity (`Identity.can`). What the Schema alone settles (anyone may call, no
 *   Policy at all) is `schema`: read, not confirmed. A check on what the call is given cannot be
 *   decided before it is called: `unknown`.
 */

import type {
  LiveCount,
  LivePolicyCheck,
  LiveReach,
  LiveRef,
  LiveSeen,
} from '@shared/contracts/live'
import type { IrClass, IrMethod, StudioSchemaBundle } from '@shared/contracts/schema'

import { isLiveRef } from '@shared/contracts/live'
import { asJsonRecord } from '@shared/json'
import { parseClassRefKey } from '@shared/schema/identity'

import { counted } from '../project/words'
import { KERNEL_ORIGIN, resolveClass } from '../schema/inheritance'

export type LiveOutcome = 'allowed' | 'partly' | 'refused' | 'unknown'

/**
 * Where a verdict comes from: `kernel`, the instance answered it as the identity; `schema`, the
 * installed Schema alone says it, and the instance did not confirm it.
 */
export type Basis = 'kernel' | 'schema'

export interface LiveVerdict {
  readonly outcome: LiveOutcome
  readonly basis: Basis
  /** why, in a few words */
  readonly why: string
}

/** A bounded count as a figure: `1000+` past where it stopped. */
export const countWords = ({ value, more }: LiveCount): string =>
  `${value.toLocaleString('en')}${more ? '+' : ''}`

/**
 * Of `all` there are, how many the identity gets to (`got`): all of them, some, none, or, both
 * counts stopped before the end, not known.
 */
function shareOf(all: LiveCount, got: LiveCount, verb: 'Reads' | 'Reaches'): LiveVerdict {
  if (got.value === 0)
    return {
      outcome: 'refused',
      basis: 'kernel',
      why: verb === 'Reads' ? 'Reads none of them' : `Reaches none of ${countWords(all)}`,
    }
  const words = `${verb} ${countWords(got)} of ${countWords(all)}`
  if (all.more && got.more) return { outcome: 'unknown', basis: 'kernel', why: words }
  if (!all.more && got.value >= all.value)
    return {
      outcome: 'allowed',
      basis: 'kernel',
      why: verb === 'Reads' ? 'Reads all of them' : `Reaches all ${countWords(all)}`,
    }
  return { outcome: 'partly', basis: 'kernel', why: words }
}

/** Of the Nodes of a Class, how many the identity reads beside how many there are. */
export function shareVerdict(all: LiveCount, seen: LiveCount): LiveVerdict | undefined {
  return all.value === 0 ? undefined : shareOf(all, seen, 'Reads')
}

/** Whether the identity reads the Node `id`, and whole, as the instance answered it. */
export function readVerdict(seen: LiveSeen, id: string): LiveVerdict {
  const node = seen.nodes[id]
  if (node === undefined)
    return seen.complete
      ? { outcome: 'refused', basis: 'kernel', why: 'Cannot read it' }
      : { outcome: 'unknown', basis: 'kernel', why: 'The instance stopped before answering' }
  const withheld = node.withheld.length
  return withheld === 0
    ? { outcome: 'allowed', basis: 'kernel', why: 'Reads it' }
    : {
        outcome: 'partly',
        basis: 'kernel',
        why: `${counted(withheld, 'value')} withheld`,
      }
}

/** One relationship from a Node: how far the root and the identity reach along it. */
interface Reach {
  readonly step: number
  readonly all: LiveCount
  readonly verdict: LiveVerdict
}

/**
 * Along each relationship the root reaches a Node by, what the identity reaches: all of them, some,
 * none. A relationship with no Edge from the Node, or one the instance does not declare, has
 * nothing to tell and is left out.
 */
export function reachVerdicts(all: LiveReach, seen: LiveReach): Reach[] {
  if (all === null) return []
  return all.flatMap((count, step): Reach[] => {
    if (count === null || count.value === 0) return []
    // a Node the identity cannot read reaches nothing from it
    const reached = seen === null ? { value: 0, more: false } : seen[step]
    const verdict: LiveVerdict =
      reached === null || reached === undefined
        ? { outcome: 'unknown', basis: 'kernel', why: 'Not answered' }
        : shareOf(count, reached, 'Reaches')
    return [{ step, all: count, verdict }]
  })
}

// ── Call ─────────────────────────────────────────────────────────────────────────────────────

/** A Method's Policy, read: each check the Kernel decides by its index in the batch. */
type Rule =
  | { readonly kind: 'constant'; readonly value: boolean }
  | { readonly kind: 'check'; readonly index: number }
  | { readonly kind: 'unknown'; readonly why: string }
  | { readonly kind: 'all' | 'any'; readonly rules: readonly Rule[] }

export interface CallPlan {
  readonly name: string
  readonly static: boolean
  /** settled by the Schema alone, before any check */
  readonly settled?: LiveVerdict
  readonly rule?: Rule
}

const ON_INPUT = 'Depends on what it is called with'

/** The checks of a batch, each asked once. */
class Batch {
  readonly checks: LivePolicyCheck[] = []
  private readonly index = new Map<string, number>()

  add(check: LivePolicyCheck): number {
    const key = JSON.stringify(check)
    let at = this.index.get(key)
    if (at === undefined) {
      at = this.checks.length
      this.checks.push(check)
      this.index.set(key, at)
    }
    return at
  }
}

/** What a Policy check's object names: the Node called on, a Definition, or what the call is given. */
function targetOf(
  object: unknown,
  self: string | undefined,
): string | LiveRef | { unknown: string } {
  const target = asJsonRecord(object)
  if (target?.kind === 'self')
    return self ?? { unknown: 'Checked on the Class itself, which Access does not ask' }
  if (target?.kind === 'ref' && isLiveRef(target.ref)) {
    const { origin, kind, name } = target.ref
    return { origin, kind, name }
  }
  if (target?.kind === 'input') return { unknown: ON_INPUT }
  return { unknown: 'A check Access does not read' }
}

const isUnknown = (target: string | LiveRef | { unknown: string }): target is { unknown: string } =>
  typeof target === 'object' && 'unknown' in target

/** A Method's Policy expression as a rule over the checks the Kernel decides. */
function ruleOf(expression: unknown, self: string | undefined, batch: Batch): Rule {
  if (expression === true) return { kind: 'constant', value: true }
  if (expression === false) return { kind: 'constant', value: false }
  const node = asJsonRecord(expression)
  if (node === undefined) return { kind: 'unknown', why: 'A rule Access does not read' }
  for (const kind of ['allOf', 'anyOf'] as const)
    if (Array.isArray(node[kind]))
      return {
        kind: kind === 'allOf' ? 'all' : 'any',
        rules: (node[kind] as unknown[]).map((each) => ruleOf(each, self, batch)),
      }
  if ('sameNode' in node) return { kind: 'unknown', why: ON_INPUT }
  const policy = isLiveRef(node.check) ? node.check : undefined
  if (policy === undefined || policy.kind !== 'policy')
    return { kind: 'unknown', why: 'A rule Access does not read' }
  const check = { origin: policy.origin, kind: policy.kind, name: policy.name }
  if ('object' in node) {
    const object = targetOf(node.object, self)
    return isUnknown(object)
      ? { kind: 'unknown', why: object.unknown }
      : { kind: 'check', index: batch.add({ policy: check, object }) }
  }
  const named = asJsonRecord(node.input)
  if (named === undefined) return { kind: 'unknown', why: 'A rule Access does not read' }
  const input: Record<string, string | LiveRef> = {}
  for (const [name, each] of Object.entries(named)) {
    const object = targetOf(each, self)
    if (isUnknown(object)) return { kind: 'unknown', why: object.unknown }
    input[name] = object
  }
  return { kind: 'check', index: batch.add({ policy: check, input }) }
}

/** What the Schema alone says of who may call a Method, before its Policy. */
function settledOf(method: IrMethod): LiveVerdict | undefined {
  if (method.auth === 'anonymous')
    return { outcome: 'allowed', basis: 'schema', why: 'Anyone may call it' }
  if (method.auth === 'authenticated')
    return { outcome: 'allowed', basis: 'schema', why: 'Any signed-in identity may call it' }
  if (method.policy === undefined)
    return { outcome: 'refused', basis: 'schema', why: 'Only its Domain may call it' }
  if (method.policy === true)
    return { outcome: 'allowed', basis: 'schema', why: 'Its Policy admits every caller' }
  return undefined
}

/**
 * The Methods a Node of `cls` may be called on, its ancestors' the bundle knows included (its own
 * first), each with the checks its Policy asks of the Kernel for the Node `self`. The Kernel's own
 * (an Identity's `whoami`, `mint`…) are every Identity's, not the Domain's: left out.
 */
export function callPlans(
  bundle: StudioSchemaBundle | undefined,
  cls: IrClass | undefined,
  self: string,
): { plans: CallPlan[]; checks: LivePolicyCheck[] } {
  const batch = new Batch()
  const plans: CallPlan[] = []
  const seen = new Set<string>()
  const visit = (member: IrClass | undefined, depth: number) => {
    if (member === undefined || member.origin === KERNEL_ORIGIN || depth > 16) return
    for (const [name, method] of Object.entries(member.methods)) {
      if (seen.has(name)) continue
      seen.add(name)
      const settled = settledOf(method)
      plans.push(
        settled === undefined
          ? {
              name,
              static: method.static,
              rule: ruleOf(method.policy, method.static ? undefined : self, batch),
            }
          : { name, static: method.static, settled },
      )
    }
    if (bundle)
      for (const parent of member.extendsRefs ?? member.extends ?? [])
        visit(resolveClass(bundle, parent), depth + 1)
  }
  visit(cls, 0)
  plans.sort((left, right) => left.name.localeCompare(right.name))
  return { plans, checks: batch.checks }
}

/** A rule's value: true, false, or not known (`why`). */
function valueOf(rule: Rule, answers: readonly boolean[]): boolean | { why: string } {
  switch (rule.kind) {
    case 'constant':
      return rule.value
    case 'check':
      return answers[rule.index] ?? { why: 'Not answered' }
    case 'unknown':
      return { why: rule.why }
    case 'all':
    case 'any': {
      const decisive = rule.kind === 'any'
      let unknown: { why: string } | undefined
      for (const each of rule.rules) {
        const value = valueOf(each, answers)
        if (value === decisive) return decisive
        if (typeof value !== 'boolean') unknown ??= value
      }
      return unknown ?? !decisive
    }
  }
}

/** Whether a rule asks the Kernel anything. */
const asks = (rule: Rule): boolean =>
  rule.kind === 'check' || ((rule.kind === 'all' || rule.kind === 'any') && rule.rules.some(asks))

/** A Method's call verdict, once the Kernel decided its checks (`answers`, in batch order). */
export function callVerdict(plan: CallPlan, answers: readonly boolean[]): LiveVerdict {
  if (plan.settled) return plan.settled
  const rule = plan.rule!
  const value = valueOf(rule, answers)
  const basis: Basis = asks(rule) ? 'kernel' : 'schema'
  if (value === true) return { outcome: 'allowed', basis, why: 'Its Policy admits them' }
  if (value === false) return { outcome: 'refused', basis, why: 'Its Policy refuses them' }
  return { outcome: 'unknown', basis, why: value.why }
}

/**
 * A Method's call verdict for the instance's root: the Kernel admits its root to every Method
 * before any Policy, and `Identity.can` answers the Policy alone, so nothing is asked of it. What
 * the Schema lets anyone call keeps its own reason.
 */
export function rootCallVerdict(plan: CallPlan): LiveVerdict {
  return plan.settled?.outcome === 'allowed'
    ? plan.settled
    : { outcome: 'allowed', basis: 'kernel', why: 'The root may call every Method' }
}

/** The Domain's Class of a Class key, its own or one it imports. */
export function classOf(bundle: StudioSchemaBundle | undefined, key: string): IrClass | undefined {
  const ref = parseClassRefKey(key)
  return bundle && ref ? resolveClass(bundle, ref) : undefined
}
