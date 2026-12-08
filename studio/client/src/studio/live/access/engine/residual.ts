/**
 * What a rule still asks once what is known of the instance is folded in: the Kernel's own
 * three-valued residual (`residualProgram` of `@astrale-os/kernel-core`, AUTH-AUTHORITY-RESIDUAL),
 * over the facts Live read as the instance's root.
 *
 * Each atom that reads nothing the call gives (an identity's composition, a fixed reference) is
 * decided on those facts when they hold it, and left in place when they do not: a fact Live did
 * not read is never taken for false. What remains names the inputs it still reads: the Node a rule
 * is about, a call's own inputs. True or false, the rule is decided.
 *
 * This is the layer to swap when the Kernel publishes its lowering and residual (proposal 5):
 * `lower.ts` beside it is the only other one that knows the Kernel's language.
 */

import type { ClassRef } from '@astrale-os/kernel-dsl/v1/addressing'

import {
  type AuthorityExpr,
  type AuthorityProgram,
  type AuthoritySnapshot,
  type AuthorityVocabulary,
  closeComposition,
  type CompositionClosure,
  createAuthorityEvaluator,
  fixedPaths,
  mapTerms,
  type PredicateRef,
  requiredInputs,
  type Term,
  residualProgram,
} from '@astrale-os/kernel-core/auth/authority'

/** The Kernel's Node id, as its terms name one. */
type NodeId = Extract<Term, { kind: 'node' }>['id']

const KERNEL = 'kernel.astrale.ai'
const kernelClass = (name: string): ClassRef => ({ origin: KERNEL, kind: 'class', name })

/** The Kernel's authority vocabulary, as `@astrale-os/kernel-core/schema` declares it. */
export const VOCABULARY: AuthorityVocabulary = {
  identity: kernelClass('Identity'),
  composition: {
    extension: kernelClass('extends_with'),
    constraint: kernelClass('constrained_by'),
    exclusion: kernelClass('excluded_from'),
  },
  capabilities: {
    create: kernelClass('scope_create'),
    read: kernelClass('scope_read'),
    traverse: kernelClass('scope_traverse'),
    update: kernelClass('scope_update'),
    delete: kernelClass('scope_delete'),
  },
  instanceOf: kernelClass('instance_of'),
}

/** The relationships an identity's composition follows, out of it, by Class key. */
export const COMPOSITION: readonly string[] = [
  `${KERNEL}:class.extends_with`,
  `${KERNEL}:class.constrained_by`,
  `${KERNEL}:class.excluded_from`,
]

export const classKey = (ref: ClassRef): string => `${ref.origin}:class.${ref.name}`

/**
 * What Live read of the instance as its root, as far as it read it. Anything absent was not read,
 * and is not known: an Edge list is complete for a Node and a relationship it holds at all.
 */
export interface Facts {
  /** each Node read, by id: its Class */
  readonly nodes: ReadonlyMap<string, ClassRef>
  /** each Node's Edges out, by relationship Class key: the Nodes they reach */
  readonly out: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
  /** each fixed reference resolved, by its Path (`/:<origin>:<kind>.<name>`): the Nodes it names */
  readonly paths: ReadonlyMap<string, readonly string[]>
}

export const NO_FACTS: Facts = { nodes: new Map(), out: new Map(), paths: new Map() }

/** A fact asked that Live did not read. */
class Unread extends Error {}

/** The facts as the Kernel's evaluator reads a graph: what is not read throws, never answers. */
function snapshotOf(facts: Facts): AuthoritySnapshot {
  return {
    node(id) {
      const found = facts.nodes.get(id)
      if (found === undefined) throw new Unread(id)
      return { class: found }
    },
    edges(from, edge, direction) {
      const read = direction === 'out' ? facts.out.get(from)?.get(classKey(edge)) : undefined
      if (read === undefined) throw new Unread(`${from} ${classKey(edge)}`)
      return read as readonly NodeId[]
    },
    orientation: () => 'directed',
    resolve(path) {
      const raw = (path as { raw: string }).raw
      const found = facts.paths.get(raw)
      if (found !== undefined) return found as readonly NodeId[]
      if (raw.startsWith('@') && facts.nodes.has(raw.slice(1))) return [raw.slice(1) as NodeId]
      throw new Unread(raw)
    },
    nodes() {
      throw new Unread('every Node')
    },
  }
}

const identitiesOf = (facts: Facts): ClassRef[] => [
  ...new Map([...facts.nodes.values()].map((ref) => [classKey(ref), ref])).values(),
]

/** An expression with `member` as its subject, decided on the facts: undefined where they fall short. */
function evaluate(
  value: AuthorityExpr,
  member: string | undefined,
  snapshot: AuthoritySnapshot,
  identities: ClassRef[],
): boolean | undefined {
  const bound =
    member === undefined
      ? value
      : mapTerms(value, (each): Term =>
          each.kind === 'subject' ? { kind: 'node', id: member as NodeId } : each,
        )
  try {
    return createAuthorityEvaluator(
      { version: 3, identities, predicates: [bound] },
      snapshot,
      VOCABULARY,
    ).evaluate(0 as PredicateRef, {})
  } catch {
    return undefined
  }
}

/**
 * Of the identities `subject` acts through (itself first, then its composition in the order read),
 * the first that holds `rule` on its own: the witness of the way in. None when the facts tell none.
 */
export function witnessOf(
  rule: AuthorityExpr,
  members: readonly string[],
  facts: Facts,
): string | undefined {
  const snapshot = snapshotOf(facts)
  const identities = identitiesOf(facts)
  return members.find((member) => evaluate(rule, member, snapshot, identities) === true)
}

/**
 * The Paths of the fixed references rules name (`/:<origin>:core.<name>`…), as the Kernel lists
 * them: what the root resolves for the engine. A Node named by id needs none.
 */
export const refPathsOf = (rules: readonly AuthorityExpr[]): string[] =>
  fixedPaths(rules)
    .map((path) => (path as { raw: string }).raw)
    .filter((raw) => raw.startsWith('/'))

/** The inputs an expression reads, sorted. */
export const inputsOf = (expression: AuthorityExpr): readonly string[] =>
  [...requiredInputs([expression])].sort()

/** A rule, once what is known is folded in: decided, or what it still asks. */
export type Residual =
  | { readonly decided: boolean }
  | {
      readonly residual: AuthorityExpr
      /** the inputs it still reads: `object`, `input:<name>`… */
      readonly inputs: readonly string[]
    }

/**
 * `rule` for `subject`, an identity's Node id, or for whoever calls when none: each static atom the
 * facts decide replaced by its value, the rest folded in Kleene's three-valued logic. Decided only
 * when the facts decide it; otherwise what it still reads.
 */
export function residualOf(
  rule: AuthorityExpr,
  subject: string | undefined,
  facts: Facts,
): Residual {
  const root: AuthorityExpr =
    subject === undefined || rule.op === 'true' || rule.op === 'false'
      ? rule
      : { op: 'as', identity: subject as never, where: rule }
  const snapshot = snapshotOf(facts)
  const identities = identitiesOf(facts)
  const program: AuthorityProgram = { version: 3, identities, predicates: [root] }
  const closure = (member: string): CompositionClosure | undefined => {
    try {
      return closeComposition(member as NodeId, snapshot, VOCABULARY, identities)
    } catch {
      return undefined
    }
  }
  const atom = (value: AuthorityExpr, member: string | undefined) =>
    evaluate(value, member, snapshot, identities)
  const [residual] = residualProgram(program, closure, atom).program.predicates
  if (residual === undefined) return { residual: root, inputs: inputsOf(root) }
  if (residual.op === 'true') return { decided: true }
  if (residual.op === 'false') return { decided: false }
  return { residual, inputs: inputsOf(residual) }
}
