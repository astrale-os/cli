/**
 * The Classes of other Domains a Domain's behavior names: those its Queries and Mutations read,
 * write and require, those whose Methods its functions call, and those its release asks scopes on.
 * Its Schema's footprint holds only what the Schema reaches, so a Class its code alone reaches (a
 * Query over another Domain's Class) is resolved from the dependency Schemas instead: every page
 * then reads it as the Class it is, rather than leaving it out.
 */
import type { ReleaseFacts } from '../../../shared/contracts/release'
import type { SchemaIR, SchemaOverlay } from '../../../shared/contracts/schema'

import { withDependencyClasses } from '../canonical-schema'

/** The Class Keys of another Domain's Method: `<origin>:class.<Class>.<method>` names its Class. */
const METHOD_KEY = /^([^:]+:class\.[^.]+)\.[^.]+$/

/**
 * Every Class Key the behavior and the release name, as Studio keys them: a Class of the Domain by
 * its bare name, another Domain's by `<origin>:class.<Class>`.
 */
export function namedClassKeys(
  overlay: Pick<SchemaOverlay, 'handlerLinks' | 'definitions'>,
  release?: ReleaseFacts,
): string[] {
  const keys = new Set<string>()
  const ownerOf = (callable: string) => {
    const owner = METHOD_KEY.exec(callable)?.[1]
    if (owner !== undefined) keys.add(owner)
  }
  for (const definition of overlay.definitions) {
    for (const name of definition.classes) keys.add(name)
    for (const effect of definition.effects ?? []) keys.add(effect.class)
    for (const precondition of definition.preconditions ?? [])
      for (const name of precondition.classes) keys.add(name)
    for (const field of definition.input?.fields ?? [])
      for (const use of field.uses) keys.add(use.class)
  }
  for (const link of overlay.handlerLinks)
    for (const callable of link.calls ?? []) ownerOf(callable)
  for (const scope of release?.scopes ?? []) {
    if (scope.kind === 'call') ownerOf(scope.callable)
    else keys.add(`${scope.class.origin}:class.${scope.class.name}`)
  }
  return [...keys].sort()
}

/** The IR with every Class of another Domain the behavior or the release names, where `closure` declares it. */
export function withBehaviorClasses(
  ir: SchemaIR,
  at: {
    overlay: Pick<SchemaOverlay, 'handlerLinks' | 'definitions'>
    closure: readonly unknown[] | null | undefined
    release?: ReleaseFacts
  },
): SchemaIR {
  return withDependencyClasses(ir, at.closure, namedClassKeys(at.overlay, at.release))
}
