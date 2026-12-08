/**
 * A stored Policy check, lowered to the Kernel's authority language (`AuthorityExpr`), as the
 * Kernel lowers it when it installs a Schema: the same terms and the same operators, with each of
 * the Policy's inputs bound to what the check gives it.
 *
 * The Kernel does not publish its lowering yet (`docs/access-primitives.md`, proposal 5); this is a
 * thin copy of it, to be replaced by the Kernel's own. It differs in two ways, both on purpose:
 * - a relationship is matched by its own Class, where the Kernel lists its concrete descendants;
 * - the Class guard the Kernel adds on each declared input (`instance-of` its Class) is left out:
 *   the call's own input type says it already, and it would only add words to every condition.
 */

import type { AuthorityExpr, LocalDeclaration, Term } from '@astrale-os/kernel-core/auth/authority'
import type { PolicyRef } from '@astrale-os/kernel-dsl/v1/addressing'
import type {
  PolicyCheckExpression,
  PolicyCheckObject,
  PolicyDefinition,
  PolicyPatternExpression,
  PolicyPatternTerm,
  PolicyVariable,
} from '@astrale-os/kernel-dsl/v1/language'

/** The definitions a lowering reads, by `<origin>:policy.<name>`. */
export type PolicyDefinitions = (key: string) => PolicyDefinition | undefined

/** What a check binds each input of a Policy to: `object`, or one of its named inputs. */
export type Bindings = Readonly<Record<string, Term>>

/** A rule Access reads but cannot lower: a Policy it has no definition of, a reference it does not know. */
export class Unlowered extends Error {}

export const policyKey = (ref: { origin: string; kind: string; name: string }): string =>
  `${ref.origin}:${ref.kind}.${ref.name}`

/** The input a check binds to the Node it is about: a Class rule's Node, a Method's own. */
export const SELF: Term = { kind: 'input', input: 'object' }

/** A Policy input the check leaves unbound stays the Policy's own: `object`, or `input:<name>`. */
const unbound = (name: string): Term => ({
  kind: 'input',
  input:
    name === 'object' || name === 'source' || name === 'target'
      ? name
      : (`input:${name}` as `input:${string}`),
})

function term(value: PolicyPatternTerm, bindings: Bindings): Term {
  switch (value.kind) {
    case 'subject':
      return { kind: 'subject' }
    case 'object':
    case 'source':
    case 'target':
      return bindings[value.kind] ?? unbound(value.kind)
    case 'input':
      return bindings[value.name] ?? unbound(value.name)
    case 'variable':
      return { kind: 'local', id: value.id }
    case 'ref':
      if (value.ref.kind === 'method') throw new Unlowered('A Method named in a Policy')
      return { kind: 'ref', ref: value.ref as Extract<Term, { kind: 'ref' }>['ref'] }
  }
}

function local(variable: PolicyVariable): LocalDeclaration {
  const { id } = variable.variable
  if ('class' in variable) return { id, kind: 'classes', classes: [variable.class] }
  return variable.selector.kind === 'satisfies'
    ? { id, kind: 'classes', classes: [variable.selector.class] }
    : { id, kind: 'any' }
}

function pattern(value: PolicyPatternExpression, bindings: Bindings): AuthorityExpr {
  if ('sameNode' in value)
    return {
      op: 'same-node',
      left: term(value.sameNode.left, bindings),
      right: term(value.sameNode.right, bindings),
    }
  if ('exists' in value)
    return {
      op: 'exists',
      nodes: value.exists.nodes.map(local),
      where: pattern(value.exists.where, bindings),
    }
  if ('allOf' in value)
    return { op: 'all', predicates: value.allOf.map((each) => pattern(each, bindings)) }
  if ('anyOf' in value)
    return { op: 'any', predicates: value.anyOf.map((each) => pattern(each, bindings)) }
  return {
    op: 'related',
    source: term(value.source, bindings),
    via: [value.class],
    target: term(value.target, bindings),
    ...(value.repeat ? { repeat: value.repeat } : {}),
  }
}

/** A named Policy, its inputs bound by `bindings`: those left out stay the Policy's own. */
export function lowerPolicy(
  definitions: PolicyDefinitions,
  ref: PolicyRef,
  bindings: Bindings = {},
  depth = 0,
): AuthorityExpr {
  const definition = definitions(policyKey(ref))
  if (definition === undefined) throw new Unlowered(`No definition of ${policyKey(ref)}`)
  if (depth > 16) throw new Unlowered('A Policy composed too deep')
  const { expression } = definition
  if ('match' in expression) return pattern(expression.match, bindings)
  const [op, refs] =
    'allOf' in expression
      ? (['all', expression.allOf] as const)
      : (['any', expression.anyOf] as const)
  return {
    op,
    predicates: refs.map((each) => lowerPolicy(definitions, each, bindings, depth + 1)),
  }
}

/** What a check binds an input to: the Node it is about, the call's own input, or a fixed reference. */
function objectTerm(object: PolicyCheckObject): Term {
  if (object.kind === 'self') return SELF
  if (object.kind === 'input') return { kind: 'input', input: `input:${object.field}` }
  if (object.ref.kind === 'method') throw new Unlowered('A Method as an object')
  return { kind: 'ref', ref: object.ref as Extract<Term, { kind: 'ref' }>['ref'] }
}

/** A stored rule as a site writes it: a constant, a Policy on its Node, or checks. */
export type StoredRule = boolean | PolicyRef | PolicyCheckExpression

const isPolicyRef = (value: object): value is PolicyRef =>
  'kind' in value && (value as { kind: unknown }).kind === 'policy'

/** A site's stored rule, lowered: each check its Policy with the inputs it binds. */
export function lowerRule(definitions: PolicyDefinitions, rule: StoredRule): AuthorityExpr {
  if (rule === true) return { op: 'true' }
  if (rule === false) return { op: 'false' }
  if (isPolicyRef(rule)) return lowerPolicy(definitions, rule, { object: SELF })
  if ('check' in rule) {
    if ('object' in rule)
      return lowerPolicy(definitions, rule.check, { object: objectTerm(rule.object) })
    return lowerPolicy(
      definitions,
      rule.check,
      Object.fromEntries(
        Object.entries(rule.input).map(([name, each]) => [name, objectTerm(each)]),
      ),
    )
  }
  if ('sameNode' in rule)
    return {
      op: 'same-node',
      left: objectTerm(rule.sameNode.left),
      right: objectTerm(rule.sameNode.right),
    }
  if ('allOf' in rule)
    return { op: 'all', predicates: rule.allOf.map((each) => lowerRule(definitions, each)) }
  return { op: 'any', predicates: rule.anyOf.map((each) => lowerRule(definitions, each)) }
}
