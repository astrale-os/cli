# Access primitives: SDK and Kernel proposals

Studio's Live Access answers three questions about a running instance:

- What does P reach, and why? The why is the way in, the witness and the condition left.
- Who reaches X?
- Whom does Policy Y admit?

Studio answers them today with what an instance already offers. Some answers need primitives the
Kernel does not publish yet. Each section below proposes one, says where it plugs into Studio,
and says what Studio shows until it exists.

No issue has been opened for these proposals. This file is meant to be handed on as it is.

## What Studio does today

The adapter lives in `studio/client/src/studio/live/access/adapter.ts`. It is one interface,
`AccessFacts`, with four methods: `who`, `reach`, `whoReaches` and `whoMatches`. They are answered
from four sources.

1. **Impersonation.** The Studio server opens a session as an identity that signs in (View as).
   It reads the graph as that identity: the Nodes it sees, the values withheld, and how far it
   reaches along a relationship.
2. **`Identity.can`, as that identity.** A Policy check `{ policy, object }` or `{ policy, input }`
   is decided by the Kernel. It executes nothing.
3. **The static engine, on facts read as root.** The root reads each identity's composition
   (`extends_with`, `constrained_by`, `excluded_from`) and resolves the rules' fixed references.
   To resolve a reference, it runs a Query with the node source term `{ path }`. The engine
   lowers each stored Policy check to the Kernel's `AuthorityExpr`. Then it folds in those facts
   with the Kernel's own three-valued `residualProgram`, which the SDK publishes. The result is
   one of three:
   - decided;
   - a condition left on the call's inputs (`if …`);
   - left as it is, because a fact was not read. Studio never takes an unread fact for false.

   The engine is `engine/lower.ts` and `engine/residual.ts`. Both take the Kernel's languages
   from one file, `engine/language.ts`, which imports only the SDK (proposal 6).
4. **The installed Schema.** Studio reads which rule sits on which slot, Method or function, and
   which Policies it checks.

When an answer needs a primitive that does not exist yet, Studio shows `can’t tell yet` and gives
the reason on hover. It never guesses. The type that carries this is `Missing`, and the primitive
it waits for is named in `Primitive`, both in `verdicts.ts`. The adapter's seam is
`KernelPrimitives`: give it one of the primitives below, and the adapter asks the instance instead
of the engine.

## 1. `can` for another identity (`canFor`)

**Gap.** `Identity.can` decides only for the session's own identity. Studio can impersonate only
an identity that signs in. A group, a Role or an Agent identity cannot be viewed as. So a check
the engine cannot settle for them stays unknown. In the fixture, Support's Ticket delete
(`hasRole(manager)`) is one such check.

**Proposal.** Add an authority-gated decision for a named subject:

```ts
// SDK: ClientSession['auth']
can(checks: PolicyCheck[], options?: { subject?: NodeId; signal?: AbortSignal }): Promise<boolean[]>
```

- The Kernel evaluates exactly as it does for the session's identity, but with `subject` in the
  subject role. It executes nothing and mutates nothing.
- Only the root may name a `subject`, or an identity holding a dedicated grant such as
  `kernel:auth.inspect`. Anyone else is refused with the same error as a refused read. The answer
  must not reveal more than impersonation would.
- Batches have the same size limit as `can` (256 checks).

**Studio seam.** `KernelPrimitives.canFor(who, checks, signal)`. Once it is given, the adapter
stops impersonating to ask `can`. The `MISSING.canFor` label goes away.

## 2. Explain a decision (`explain`)

**Gap.** `can` answers yes or no. When the instance says yes, Studio cannot tell which member of
the identity's composition held the check (the witness), or which branch of an `anyOf` matched.
Studio rebuilds this with the engine on root-read facts. Where the engine cannot, it shows the
answer without the way (`MISSING.explain`).

**Proposal.** Return a proof alongside each decision:

```ts
can(checks, { explain: true }): Promise<Array<{
  allowed: boolean
  /** the identity of the subject's composition that held the check */
  witness?: NodeId
  /** the branch path through allOf / anyOf that decided it */
  branch?: number[]
  /** for a refusal: the gates not matched */
  notMatched?: PolicyRef[]
}>>
```

- The proof is computed during the same evaluation, at no extra reads.
- `witness` and `branch` are omitted when the reader may not read the witness Node.

**Studio seam.** `KernelPrimitives.explain(who, check, signal)`. The witness feeds the Through
column, and the lit path comes from the instance instead of the engine.

## 3. Who can (`whoCan`)

**Gap.** "Who reaches this Ticket" is answered only for the identities Studio asks about: the
root, the viewer, and a relevant few of each kind. Everyone else is shown as
`Everyone else — can’t tell yet` (`MISSING.whoCan`).

**Proposal.** Add a bounded, paged enumeration of the identities a site admits:

```ts
// SDK: ClientSession['auth']
whoCan(site: { class: ClassRef; operation: ClassOperation } | { method: MethodRef } | { function: FunctionRef },
       options?: { object?: NodeId; page?: Paging; signal?: AbortSignal }):
  Promise<{ identities: Array<{ id: NodeId; conditional: boolean }>; complete: boolean }>
```

- Each identity is evaluated against the site's rule, with a fixed `object` when one is given.
- `conditional: true` marks an identity admitted only for some objects or inputs. That is the
  residual's "if".
- It is gated like `canFor`. Results are paged, and `complete` says whether the enumeration ran
  to the end.

**Studio seam.** `KernelPrimitives.whoCan(site, signal)`. Its answer replaces the "Everyone else"
row.

## 4. Filter by a Policy (`policyFilter`, #865)

**Gap.** "Whom does Policy Y admit" has the same limit as `whoCan`, but for a named Policy, before
any use site. The Query language has no term that filters Nodes by a Policy
(`MISSING.policyFilter`). This is the request tracked as #865.

**Proposal.** Add a Query filter term:

```ts
{ where: { satisfies: { policy: PolicyRef, as: 'subject', input?: Record<string, NodeSource> } } }
```

- It keeps the Nodes that, taken as the subject, satisfy the Policy with the given inputs.
- With `as: 'object'`, it keeps the Nodes the reader may act on through the Policy. This is the
  same term Views need for "the Tickets I may update".
- It is evaluated with the same residual machinery as `can`, so it is consistent with it by
  construction.

**Studio seam.** `KernelPrimitives.policyFilter(policy, signal)`. It replaces the "Everyone else"
row on a Policy's page.

## 5. Publish the lowering and the residual

**Gap.** Studio lowers stored Policy checks to `AuthorityExpr` itself (`engine/lower.ts`). This is
a thin copy of the Kernel's install-time lowering, with two deliberate differences:

- a relationship is matched by its own Class, where the Kernel lists its concrete descendants;
- the `instance-of` guard on declared inputs is dropped.

The residual is the Kernel's own (`residualProgram`, from the SDK's `authority`). It runs over
facts Studio reads as root.
Any drift between Studio's copy and the Kernel's lowering would make Studio explain a rule the
Kernel does not enforce.

**Proposal.**

- Export the Kernel's lowering through the SDK, beside the residual in `authority`, as a pure
  function: `lowerSlot(definitions, use) → AuthorityProgram`.
- Or publish the installed programs through the SDK:
  `schema.authority(origin) → Record<SiteKey, AuthorityProgram>`. Each program would be read as
  the root, or under the gate of proposal 1.
- Optionally, add a server-side `residual(subject, site)` that returns the Kernel's own residual
  over the instance's facts. Studio would then stop reading compositions and resolving references
  itself.

**Studio seam.** `engine/lower.ts` and `engine/residual.ts` are the only files that know the
Kernel's language, and they take it from `engine/language.ts`. Swapping in the published lowering
replaces `lower.ts`. A server-side residual
replaces both, and also the root-read facts the adapter gathers.

## 6. Name the Kernel's languages in the SDK facades

**Gap.** Studio depends on no Kernel package. It reads Kernel semantics only through the SDK and
Shell facades, and `scripts/verify-public-dependency-boundary.mjs` fails the build otherwise. Access
takes all it needs from two SDK entries, in one file, `engine/language.ts`:

- `@astrale-os/sdk/auth`, as `authority`: the authority language (`AuthorityExpr`, `Term`,
  `LocalDeclaration`, `AuthorityProgram`, `PredicateRef`), and its semantics (`residualProgram`,
  `createAuthorityEvaluator`, `closeComposition`, `fixedPaths`, `mapTerms`, `requiredInputs`,
  `termPath`, with `AuthoritySnapshot`, `AuthorityVocabulary` and `CompositionClosure`);
- `@astrale-os/sdk/schema`: the Policy language (`PolicyDefinition`, `PolicyCheckExpression`,
  `PolicyCheckObject`, `PolicyRef`, `ClassRef`).

Three things are not named by the SDK:

- **The Policy pattern types** `PolicyPatternExpression`, `PolicyPatternTerm` and
  `PolicyVariable`. Studio reads them off `PolicyDefinition['expression']`. A unit test in
  `engine/engine.test.ts` stops compiling if that shape moves.
- **`authority` itself.** It reaches Studio only because `@astrale-os/sdk/auth` re-exports all of
  the Kernel's `auth` (`export *`). It is not a named, documented part of the SDK's surface, so a
  narrower re-export would remove it without notice.
- **The authority vocabulary**: the Classes an identity's composition and capabilities follow
  (`Identity`, `extends_with`, `constrained_by`, `excluded_from`, `scope_*`, `instance_of`).
  `engine/residual.ts` writes it by hand. The SDK publishes only the legacy
  `AuthorityRelations`.

**Proposal.**

- Re-export the three pattern types by name from `@astrale-os/sdk/schema`, next to
  `PolicyCheckObject`, which it already names.
- Document `authority` as a member of `@astrale-os/sdk/auth`, or give it its own entry
  (`@astrale-os/sdk/auth/authority`). The evaluator and the residual are its stable surface.
- Export the Kernel's `AuthorityVocabulary` value, so no client writes those Classes by hand.

**Studio seam.** `engine/language.ts`: swap the three derived types for the SDK's names. In
`engine/residual.ts`, swap `VOCABULARY` for the SDK's.

**Until it exists.** Nothing degrades today: every name Access uses is reachable through the SDK.
If one leaves the SDK, the rule is to show the answers that need it as `can’t tell yet`, with the
missing facade as the reason. Studio does not copy the Kernel's code or reach into its packages.

## Already done without a new primitive: resolving fixed references

A rule can name a core Node, such as `hasRole(agent)`. The engine needs that Node's id to decide
the rule. The Kernel's Query already resolves a core path through the node source term
`{ path: '/:origin:core.name' }`. Studio's server runs one Query per path as the root
(`pathsOf` in `studio/server/instances/live-access.ts`, at most `PATHS_LIMIT` paths). No proposal
is needed. A batched path resolution in the SDK would only save round trips.

## How to tell a primitive has landed

For each primitive above, the matching `can’t tell yet` cases in Studio's e2e fixture
(`studio/e2e/live-access.spec.ts`) turn into decided answers:

| Primitive | Fixture case that turns into a decided answer |
| --- | --- |
| `canFor` | Support, Ticket delete |
| `whoCan` | "Everyone else" on a Class |
| `policyFilter` | "Everyone else" on a Policy |
| `explain` | ways shown without a witness |

Each case asserts its `data-missing` attribute today. Update the assertion when its primitive is
wired in.
