/**
 * The Kernel's languages as the SDK publishes them: the one place Access takes them from.
 *
 * Studio reads Kernel semantics only through the SDK and Shell facades. The authority language and
 * its semantics (the evaluator, the three-valued residual) are the SDK's `authority`, from its
 * `auth` entry; the Policy language is its `schema` entry. Three Policy pattern types the SDK does
 * not name yet are read off the `PolicyDefinition` it does name: `docs/access-primitives.md`
 * proposes that the SDK names them, and this file is where they plug in when it does.
 */

import type { PolicyDefinition } from '@astrale-os/sdk/schema'

import { authority } from '@astrale-os/sdk/auth'

export { authority }

export type {
  ClassRef,
  PolicyCheckExpression,
  PolicyCheckObject,
  PolicyDefinition,
  PolicyRef,
} from '@astrale-os/sdk/schema'

export type AuthorityExpr = authority.AuthorityExpr
export type AuthorityProgram = authority.AuthorityProgram
export type AuthoritySnapshot = authority.AuthoritySnapshot
export type AuthorityVocabulary = authority.AuthorityVocabulary
export type CompositionClosure = authority.CompositionClosure
export type LocalDeclaration = authority.LocalDeclaration
export type PredicateRef = authority.PredicateRef
export type Term = authority.Term

/** What a Policy's `match` holds: its pattern. */
export type PolicyPatternExpression = Extract<
  PolicyDefinition['expression'],
  { readonly match: unknown }
>['match']

/** One end of an edge in a pattern: the caller, the object, an input, a variable or a ref. */
export type PolicyPatternTerm = Extract<
  PolicyPatternExpression,
  { readonly source: unknown }
>['source']

/** A Node a pattern's `exists` binds, by its Class or a selector. */
export type PolicyVariable = Extract<
  PolicyPatternExpression,
  { readonly exists: unknown }
>['exists']['nodes'][number]
