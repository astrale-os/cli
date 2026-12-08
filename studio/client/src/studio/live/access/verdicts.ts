/**
 * A verdict: whether someone may do something, read from a site's plan and the value of each of
 * its checks. Four answers, never a guess: allowed; refused; allowed `if` a condition on what the
 * call is about holds (the residual, written on the step that reads it); or not known yet, with the
 * primitive that would tell it.
 *
 * Checks are combined in Kleene's three-valued logic: a refusal decides `all`, an admission decides
 * `any`, and what is not known stays not known. A condition is kept as the Kernel's own expression,
 * so `all` and `any` of conditions read as one.
 */

import type { AuthorityExpr } from '@astrale-os/kernel-core/auth/authority'

import type { Check, Plan, Site } from './model'

import { inputsOf } from './engine/residual'
import { conditionWords, type Lexicon } from './engine/words'
import { GATES } from './model'

/** A Kernel primitive Access waits for: what it would answer, once published. */
export type Primitive = 'explain' | 'whoCan' | 'canFor' | 'policyFilter'

/** What is not known yet, and why: said on hover, never as an answer. */
export interface Missing {
  readonly primitive?: Primitive
  readonly why: string
}

export const MISSING: Readonly<Record<Primitive, Missing>> = {
  canFor: {
    primitive: 'canFor',
    why: 'The instance decides a Policy only for whoever it is viewed as, and it can’t be viewed as this identity. It needs `can` for another identity.',
  },
  whoCan: {
    primitive: 'whoCan',
    why: 'Only the identities shown were asked. Listing everyone who may needs the instance to answer “who can”.',
  },
  policyFilter: {
    primitive: 'policyFilter',
    why: 'Only the identities shown were asked. Listing everyone a Policy admits needs the instance to filter by a Policy (#865).',
  },
  explain: {
    primitive: 'explain',
    why: 'The instance says yes, but not which way. It needs the instance to explain its answer.',
  },
}

/** Where an answer comes from: the instance itself, the engine on what the root read, the Schema. */
export type Basis = 'instance' | 'engine' | 'schema' | 'root'

/** One check, decided for someone. */
export type Leaf =
  | {
      readonly state: 'allowed' | 'refused'
      readonly basis: 'instance' | 'engine'
      /** the identity, of those they act through, that holds it; none when not known */
      readonly witness?: string
    }
  | { readonly state: 'if'; readonly residual: AuthorityExpr }
  | { readonly state: 'unknown'; readonly missing: Missing }

export type State = 'allowed' | 'refused' | 'if' | 'unknown'

/** A gate passed on the way in, the check that passed it, and who of those acting held it. */
export interface Step {
  readonly gate: string
  readonly check?: string
  readonly witness?: string
}

export interface Verdict {
  readonly state: State
  readonly basis?: Basis
  /** `if`: what it still asks */
  readonly residual?: AuthorityExpr
  /** `unknown`: what would tell */
  readonly missing?: Missing
  /** the gates it passes; for `if` and `unknown`, those it may */
  readonly way: readonly Step[]
  /** the gates it does not pass */
  readonly notMatched: readonly string[]
  /** of a Class's Nodes, how many they read, of how many there are */
  readonly share?: { readonly seen: number; readonly of: number }
}

const WEAKER: readonly Basis[] = ['engine', 'schema', 'instance', 'root']
const weakest = (verdicts: readonly Verdict[]): Basis | undefined =>
  WEAKER.find((basis) => verdicts.some((each) => each.basis === basis))

const unique = <T>(values: readonly T[], key: (value: T) => string): T[] => [
  ...new Map(values.map((value) => [key(value), value])).values(),
]
const stepKey = (step: Step) => `${step.gate}\u0000${step.check ?? ''}`

function combine(kind: 'all' | 'any', parts: readonly Verdict[]): Verdict {
  const of = (state: State) => parts.filter((each) => each.state === state)
  const refused = of('refused')
  const allowed = of('allowed')
  const unknown = of('unknown')
  const conditional = of('if')
  const ways = (verdicts: readonly Verdict[]) =>
    unique(
      verdicts.flatMap((each) => each.way),
      stepKey,
    )
  const notMatched = [...new Set(refused.flatMap((each) => each.notMatched))]
  if (kind === 'all') {
    if (refused.length > 0)
      return { state: 'refused', basis: refused[0]!.basis!, way: [], notMatched }
    if (unknown.length > 0)
      return { state: 'unknown', missing: unknown[0]!.missing!, way: ways(parts), notMatched: [] }
    if (conditional.length > 0)
      return {
        state: 'if',
        residual: joined('all', conditional),
        basis: 'engine',
        way: ways(parts),
        notMatched: [],
      }
    return { state: 'allowed', basis: weakest(parts) ?? 'schema', way: ways(parts), notMatched: [] }
  }
  if (allowed.length > 0) {
    // one way in is enough: the instance's own answer first
    const first = allowed.find((each) => each.basis === 'instance') ?? allowed[0]!
    return { ...first, notMatched }
  }
  if (unknown.length > 0)
    return {
      state: 'unknown',
      missing: unknown[0]!.missing!,
      way: ways([...unknown, ...conditional]),
      notMatched,
    }
  if (conditional.length > 0)
    return {
      state: 'if',
      residual: joined('any', conditional),
      basis: 'engine',
      way: ways(conditional),
      notMatched,
    }
  return { state: 'refused', basis: weakest(parts) ?? 'schema', way: [], notMatched }
}

function joined(op: 'all' | 'any', verdicts: readonly Verdict[]): AuthorityExpr {
  const residuals = verdicts.map((each) => each.residual!)
  return residuals.length === 1 ? residuals[0]! : { op, predicates: residuals }
}

function ofLeaf(check: Check, leaf: Leaf | undefined): Verdict {
  const gate = check.gate
  const step: Step = { ...(gate ? { gate } : { gate: '' }), check: check.id }
  if (leaf === undefined || leaf.state === 'unknown')
    return {
      state: 'unknown',
      missing: leaf?.missing ?? { why: check.unread ?? 'Not asked yet.' },
      way: gate ? [step] : [],
      notMatched: [],
    }
  if (leaf.state === 'if')
    return {
      state: 'if',
      basis: 'engine',
      residual: leaf.residual,
      way: gate ? [step] : [],
      notMatched: [],
    }
  if (leaf.state === 'refused')
    return { state: 'refused', basis: leaf.basis, way: [], notMatched: gate ? [gate] : [] }
  return {
    state: 'allowed',
    basis: leaf.basis,
    way: gate ? [{ ...step, ...(leaf.witness ? { witness: leaf.witness } : {}) }] : [],
    notMatched: [],
  }
}

/** A site's verdict for someone, from the value of each of its checks, by check id. */
export function verdictOf(site: Site, leaves: ReadonlyMap<string, Leaf>): Verdict {
  const visit = (plan: Plan): Verdict => {
    if (plan.kind === 'gate') {
      const gate = GATES[plan.gate].id
      return plan.gate === 'closed'
        ? { state: 'refused', basis: 'schema', way: [], notMatched: [gate] }
        : { state: 'allowed', basis: 'schema', way: [{ gate }], notMatched: [] }
    }
    if (plan.kind === 'check') {
      const check = site.checks[plan.check]!
      return ofLeaf(check, leaves.get(check.id))
    }
    return combine(plan.kind, plan.plans.map(visit))
  }
  return visit(site.plan)
}

/** The root's verdict, everywhere: the Kernel lets it through every gate. */
export const ROOT_VERDICT: Verdict = {
  state: 'allowed',
  basis: 'root',
  way: [{ gate: GATES.root.id }],
  notMatched: [],
}

/** A check's value from the engine's residual: a condition only where it reads what the call gives. */
export function leafOfResidual(
  residual: { decided: boolean } | { residual: AuthorityExpr; inputs: readonly string[] },
  witness: string | undefined,
  missing: Missing,
): Leaf {
  if ('decided' in residual)
    return {
      state: residual.decided ? 'allowed' : 'refused',
      basis: 'engine',
      ...(residual.decided && witness ? { witness } : {}),
    }
  // a part that reads nothing the call gives, and was left undecided: a fact Live could not read
  return staticLeft(residual.residual)
    ? { state: 'unknown', missing }
    : { state: 'if', residual: residual.residual }
}

/** Whether a residual still holds a part that reads none of the call's inputs. */
function staticLeft(value: AuthorityExpr): boolean {
  switch (value.op) {
    case 'all':
    case 'any':
      return value.predicates.some(staticLeft)
    case 'not':
      return staticLeft(value.predicate)
    case 'as':
      return staticLeft(value.where)
    case 'true':
    case 'false':
      return false
    default:
      return inputsOf(value).length === 0
  }
}

/** A verdict at a glance, in a few words. */
export function verdictWords(verdict: Verdict, op: string, lexicon: Lexicon = {}): string {
  const verb = VERBS[op] ?? [op, `can’t ${op}`]
  switch (verdict.state) {
    case 'allowed':
      return verb[0]
    case 'refused':
      return verb[1]
    case 'if':
      return conditionWords(verdict.residual!, lexicon)
    case 'unknown':
      return 'can’t tell yet'
  }
}

export const VERBS: Readonly<Record<string, readonly [string, string]>> = {
  read: ['reads', 'can’t read'],
  traverse: ['traverses', 'can’t traverse'],
  create: ['creates', 'can’t create'],
  update: ['updates', 'can’t update'],
  delete: ['deletes', 'can’t delete'],
  call: ['may call', 'can’t call'],
}

/** Whether a verdict lets someone in, or may. */
export const reaches = (verdict: Verdict | undefined): boolean =>
  verdict !== undefined && verdict.state !== 'refused'
