import type { ReleaseRoute } from '@shared/contracts/release'
/**
 * What happens, for the Inspector's Behavior lens: what changes a Class and how its state
 * moves; what a function changes, reaches and calls; what a mutation or query does; what an
 * Integration offers and who reaches it. Read from the source overlay (handler links, the
 * effects of each definition, Integration declarations), never from the Schema alone: what
 * the reading cannot follow is said, never left out.
 */
import type {
  CallAuthority,
  CallSite,
  DefinitionEffect,
  DefinitionLink,
  DefinitionPrecondition,
  DefinitionPreconditionKind,
  HandlerLink,
  IntegrationReplay,
  IrCallable,
  IrEndpoint,
  IrMethod,
  IrTrigger,
  JsonSchema,
  PreconditionCondition,
  PreconditionTerm,
  SourceGap,
  StudioSchemaBundle,
} from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { nodePathsIn } from '@shared/contracts/schema'
import { type NoCode, noBehaviorOf } from '@shared/contracts/source'
import { classRefKey } from '@shared/schema/identity'

import { type FunctionKind, functionKindOf } from '@/lib/callable'
import { describe, fieldChildren } from '@/lib/value-type'
import { viewAnchor } from '@/lib/views'

import type { Lifetime } from '../lenses/lifetimes'

import { edgeEndsOf, edgeVerb } from '../lenses/behavior'
import { type Consequence, consequencesOf, type DeletionOutcome } from '../lenses/deletion'
import { nameWords } from '../lenses/pages'
import { endpointRefs } from '../lenses/structure'
import { domainName } from '../project/words'
import {
  callableKeyOf,
  definitionTarget,
  effectClass,
  foreignCallableOf,
  reachUsers,
} from '../schema/definitions'
import { type EnvironmentNeeds, needsOf } from '../schema/environment'
import { ancestryOfClass, inheritedGroupsOfClass, resolveClass } from '../schema/inheritance'
import {
  type IntegrationCall,
  integrationCall,
  integrationTarget,
  integrationWords,
  type IntegrationWords,
  type RetrySafety,
  retrySafetyOf,
  retryTitle,
} from '../schema/integrations'
import { triggerTargetOf, triggerWords } from '../schema/triggers'
import { authoritiesOf } from './authority'
import {
  type ClassLink,
  classLink,
  type Phrase,
  inner,
  type StateMachine,
  structureOf,
  type ValueType,
  valueTypeOf,
} from './structure'
import { callableTargetOf, type InspectorTarget } from './target'
import { articleOf, NO_TERMS, type Terms } from './words'

/** Why a bundle holds nothing of what its functions do, as a behavior states it. */
function noCodeIn(bundle: StudioSchemaBundle): { noCode?: NoCode } {
  const noCode = noBehaviorOf(bundle)
  return noCode === undefined ? {} : { noCode }
}

/**
 * What a bundle's release says of one callable keyed as the overlay keys it: whether it binds it to
 * code (one of the Domain's own, not abstract), the routes that call it, and whether it asks to
 * call it. Nothing where no release was read.
 */
function releaseOfCallable(
  bundle: StudioSchemaBundle,
  key: string,
  own: boolean,
  abstract: boolean,
): Pick<FunctionBehavior, 'bound' | 'routes' | 'scoped'> {
  const release = bundle.release
  if (release === undefined) return {}
  const routes = own ? release.routes?.filter((route) => route.callable === key) : undefined
  const scoped = release.scopes.some((scope) => scope.kind === 'call' && scope.callable === key)
  return {
    ...(own && !abstract ? { bound: release.implemented.includes(key) } : {}),
    ...(routes && routes.length > 0 ? { routes } : {}),
    ...(scoped ? { scoped: true as const } : {}),
  }
}

/** The scopes a bundle's release asks on a Class; nothing where it asks none or none was read. */
function scopesOn(bundle: StudioSchemaBundle, ref: IrClassRef): { scopes?: readonly string[] } {
  const operations = (bundle.release?.scopes ?? []).flatMap((scope) =>
    scope.kind === 'class' && scope.class.origin === ref.origin && scope.class.name === ref.name
      ? scope.operations
      : [],
  )
  return operations.length > 0 ? { scopes: [...new Set(operations)] } : {}
}

/** A function or Method named on the page, with the selection that opens it. */
export interface CallableLink {
  readonly target: string
  /** `Class.method`, or a function's name; a Method of another Domain, by its Class's Key */
  readonly key: string
  /** the Domain that declares it, when another one does, and the name it is read by there */
  readonly foreign?: { readonly origin: string; readonly domain: string; readonly name: string }
  readonly kind?: FunctionKind
}

/** A mutation or query named on the page. */
export interface DefinitionRef {
  readonly target: string
  readonly id: string
  readonly kind: 'query' | 'mutation'
  /** where it is declared, relative to the Domain */
  readonly source: { readonly file: string; readonly line: number }
}

/** The change a write makes to a Class. */
export type ChangeVerb = 'create' | 'update' | 'delete' | 'transition' | 'link' | 'unlink'

/** A function that makes one kind of change, with the definitions that make it. */
export interface ChangeBy {
  readonly fn: CallableLink
  readonly definitions: readonly DefinitionRef[]
  /** the relationship a link or unlink writes */
  readonly relationships: readonly ClassLink[]
  /** the ancestor the change names, when it names no end or Class that is the Class alone */
  readonly through?: ClassLink
  /**
   * a deletion's links that stop it, as the Kernel's lifetimes say: those it is refused while
   * the Node has, and those the reading cannot tell it deletes first
   */
  readonly blocked?: readonly DeletionMeets[]
  /**
   * whose rights its mutations write with, each once; absent where its behavior data places no
   * call
   */
  readonly authority?: readonly CallAuthority[]
}

/** What becomes of a deleted Node's links of some relationships, as the Kernel's lifetimes say. */
export type DeletionMeets = { readonly relationships: readonly ClassLink[] } & (
  | { readonly outcome: Exclude<DeletionOutcome, 'unlinked'> }
  | {
      readonly outcome: 'unlinked'
      /**
       * the lifetime of the links the mutation unlinks itself: `restrict`, they would refuse the
       * deletion were they left; `detach`, they would go with the Node anyway
       */
      readonly lifetime: Lifetime
    }
)

export interface ChangeGroup {
  readonly verb: ChangeVerb
  /** `Create a Host`, `Link a Host` */
  readonly label: string
  /** functions whose mutations name the Class itself */
  readonly by: readonly ChangeBy[]
  /** functions whose mutations may: they name an ancestor, or an end that accepts other Classes too */
  readonly may: readonly ChangeBy[]
}

/** A declared transition, and the functions that make it where the source says so. */
export interface LifecycleStep {
  readonly from: string
  readonly event: string
  readonly to: string
  /** functions whose mutations make this step, `from` and event as written */
  readonly by: readonly CallableLink[]
  /** functions whose mutations write this step as declared but name the Class only through a base */
  readonly base: readonly { readonly fn: CallableLink; readonly through: ClassLink }[]
  /** functions whose mutations write the event without the state it leaves: any step on it */
  readonly may: readonly CallableLink[]
}

/**
 * Functions that may make any step on some events, stated once for the lifecycle rather than
 * under each step: their mutations write the event without the state it leaves, and name the
 * Class itself (`event`) or only through a base (`base`).
 */
export interface LooseMoves {
  readonly by: readonly CallableLink[]
  readonly events: readonly string[]
  readonly reason: 'event' | 'base'
}

export interface Lifecycle {
  readonly property: string
  readonly initial?: string
  readonly states: readonly string[]
  readonly steps: readonly LifecycleStep[]
  /** the `may` of every step, grouped by the functions that share the same events and reason */
  readonly loose: readonly LooseMoves[]
  /** functions that move the state by an event the reading cannot tell */
  readonly untold: readonly CallableLink[]
}

export interface ClassBehavior {
  readonly kind: 'class'
  readonly name: string
  readonly relationship: boolean
  /** why the bundle holds no handler sources to read what it does from, if it holds none */
  readonly noCode?: NoCode
  /** the scopes its Domain's release asks on it */
  readonly scopes?: readonly string[]
  readonly groups: readonly ChangeGroup[]
  readonly lifecycles: readonly Lifecycle[]
  /** mutations that change it but no function's handler reaches */
  readonly unreached: readonly DefinitionRef[]
  /** functions whose queries or preconditions read it, without changing it */
  readonly readers: readonly CallableLink[]
  /** mutations whose reading names a Class it cannot tell: any of them may change it too */
  readonly untold: readonly DefinitionRef[]
  /** the Methods declared on it, then the contracts it inherits, each with the Class that declares it */
  readonly methods: readonly MethodLine[]
  /** the Domain functions whose input points at it */
  readonly functions: readonly CallableLink[]
}

/** A Method a Class has: its own, or a contract a base declares (`from`). */
export interface MethodLine {
  readonly fn: CallableLink
  readonly name: string
  readonly static: boolean
  readonly abstract: boolean
  readonly from?: ClassLink
  /** whether the bundle declares it, so opening it shows something: an imported base's does not */
  readonly open: boolean
}

/** A field of an input or output, in words. */
export interface FieldLine extends ValueType {
  readonly name: string
  readonly required: boolean
  readonly description?: string
}

/** What an effect line says: a write or a read. A precondition is read whole (`PreconditionLine`). */
export type SaidEffect = DefinitionEffect & {
  readonly kind: Exclude<DefinitionEffect['kind'], 'expect'>
}

/** One thing a definition does, in source order. */
export interface EffectLine {
  readonly kind: SaidEffect['kind']
  /** the change it makes, whose word opens `words`; none for a read */
  readonly verb?: ChangeVerb
  /** `creates an Operation`, `moves an Operation from accepted to succeeded on commit` */
  readonly words: readonly Phrase[]
  /** the Class it writes or reads: a Node's, or the relationship of a link */
  readonly subject: ClassLink
  readonly relationship?: ClassLink
  /** a link's two ends, by the Classes each accepts */
  readonly ends?: readonly [readonly ClassLink[], readonly ClassLink[]]
  readonly file: string
  readonly line: number
  /** a Node deletion's links, by what becomes of them: refused, untold, unlinked, detached */
  readonly deletion?: readonly DeletionMeets[]
  /** a link's two roles, when both ends accept the same Class: either end reads alike */
  readonly selfRoles?: readonly [string, string]
  /** how many of the source's effects it stands for, when it stands for more than one */
  readonly times?: number
}

/**
 * A mutation's writes as they read best: its Node writes first, in source order, then each
 * relationship's link writes once, by verb. A self relationship's writes at either end read as
 * one row naming both roles; the unlinks a Node deletion makes itself read under that deletion,
 * as the relationships it unlinks, and nowhere else. Every effect is in a row: `times` counts
 * the effects a row stands for.
 */
export function arrangeWrites(effects: readonly EffectLine[]): EffectLine[] {
  const nodes = effects.filter((effect) => effect.relationship === undefined)
  const unlinkedByDelete = new Set(
    nodes.flatMap((effect) =>
      (effect.deletion ?? [])
        .filter((meets) => meets.outcome === 'unlinked')
        .flatMap((meets) => meets.relationships.map((link) => link.target)),
    ),
  )
  const links = new Map<string, EffectLine[]>()
  for (const effect of effects) {
    if (effect.relationship === undefined) continue
    if (effect.kind === 'delete' && unlinkedByDelete.has(effect.relationship.target)) continue
    const key = `${effect.kind} ${effect.relationship.target}`
    links.set(key, [...(links.get(key) ?? []), effect])
  }
  return [
    ...nodes,
    ...[...links.values()].map(([first, ...rest]) =>
      rest.length === 0 ? first! : { ...first!, times: rest.length + 1 },
    ),
  ]
}

/**
 * A Class a function's mutations write, as its Writes read at rest: its verbs in the order first
 * written, the links its deletions leave to the Kernel, and each row it stands for. A link's
 * writes are its end's: the end whose Class the mutations create, else one they write, else the
 * one Class its first end accepts; a link whose ends each accept several Classes is its
 * relationship's own.
 */
export interface ClassWrites {
  readonly subject: ClassLink
  /** a link verb's relationships, counted; a Node verb's none */
  readonly verbs: readonly {
    readonly verb: ChangeVerb
    readonly relationships: readonly ClassLink[]
  }[]
  /** a deletion's links the mutations leave to the Kernel: refused, untold or detached */
  readonly meets: readonly (DeletionMeets & {
    readonly outcome: Exclude<DeletionOutcome, 'unlinked'>
  })[]
  readonly rows: readonly { readonly effect: EffectLine; readonly by: DefinitionRef }[]
}

export function writesByClass(steps: readonly DefinitionStep[]): ClassWrites[] {
  const rows = steps.flatMap((step) =>
    arrangeWrites(step.effects).map((effect) => ({ effect, by: step.definition })),
  )
  const nodes = rows.filter(({ effect }) => effect.relationship === undefined)
  const created = new Set(
    nodes.flatMap(({ effect }) => (effect.kind === 'create' ? [effect.subject.target] : [])),
  )
  const written = new Set(nodes.map(({ effect }) => effect.subject.target))
  const subjectOf = ({ subject, ends }: EffectLine): ClassLink => {
    const sole = (ends ?? []).flatMap((accepted) => (accepted.length === 1 ? [accepted[0]!] : []))
    return (
      sole.find((end) => created.has(end.target)) ??
      sole.find((end) => written.has(end.target)) ??
      sole[0] ??
      subject
    )
  }
  const classes = new Map<string, { subject: ClassLink; rows: ClassWrites['rows'][number][] }>()
  for (const row of rows) {
    const subject = subjectOf(row.effect)
    const at = classes.get(subject.target) ?? { subject, rows: [] }
    at.rows.push(row)
    classes.set(subject.target, at)
  }
  const add = (into: Map<string, ClassLink[]>, key: string, links: readonly ClassLink[]) => {
    const list = into.get(key) ?? []
    for (const link of links) if (!list.some((each) => each.target === link.target)) list.push(link)
    into.set(key, list)
  }
  return [...classes.values()].map(({ subject, rows }) => {
    const verbs = new Map<string, ClassLink[]>()
    const meets = new Map<string, ClassLink[]>()
    for (const { effect } of rows) {
      if (effect.verb !== undefined)
        add(verbs, effect.verb, effect.relationship ? [effect.relationship] : [])
      for (const each of effect.deletion ?? [])
        add(
          each.outcome === 'unlinked' ? verbs : meets,
          each.outcome === 'unlinked' ? 'unlink' : each.outcome,
          each.relationships,
        )
    }
    return {
      subject,
      verbs: [...verbs].map(([verb, relationships]) => ({
        verb: verb as ChangeVerb,
        relationships,
      })),
      meets: [...meets].map(([outcome, relationships]) => ({
        outcome: outcome as Exclude<DeletionOutcome, 'unlinked'>,
        relationships,
      })),
      rows,
    }
  })
}

export interface DefinitionStep {
  readonly definition: DefinitionRef
  readonly name?: string
  readonly doc?: string
  readonly effects: readonly EffectLine[]
  /** what a mutation requires before it writes, in source order; a query states none */
  readonly preconditions: readonly PreconditionLine[]
  readonly gaps: readonly SourceGap[]
}

/**
 * A precondition a mutation's `build` states (`mutation.expect.<kind>`): the Kernel refuses the
 * mutation where it does not hold. Read from the source as written, and checked against nothing.
 */
export interface PreconditionLine {
  readonly kind: DefinitionPreconditionKind
  /** the Classes it requires something of; none where the reading cannot tell */
  readonly classes: readonly ClassLink[]
  /** the name a refusal carries, where the source gives one */
  readonly name?: string
  /** its parts as the source writes them, in the order the SDK takes them */
  readonly terms: readonly PreconditionTerm[]
  /** the conditions and loops it is stated under, outermost first; none on every path */
  readonly under?: readonly PreconditionCondition[]
  /** the mutations that state it: one a helper they share states is read once, with each */
  readonly mutations: readonly DefinitionRef[]
  readonly file: string
  readonly line: number
  /** why the reading cannot tell all of it */
  readonly gap?: string
}

/** An Integration operation a function calls: the call as every surface says it. */
export interface OperationReach extends IntegrationCall {
  /** what another attempt may do, said in full, or that the reading cannot tell it */
  readonly meaning: string
}

export interface FunctionBehavior {
  readonly kind: 'function'
  readonly key: string
  /** why the bundle holds no handler sources to read what it does from, if it holds none */
  readonly noCode?: NoCode
  /** what its handler is defined as, undefined when none is linked */
  readonly flavor?: FunctionKind
  /** its kind, undefined where nothing tells (`functionKindOf`): its contract may tell it alone */
  readonly runsAs?: FunctionKind
  /** what its contract declares starts it with no caller, in its order */
  readonly triggers: readonly TriggerLine[]
  readonly static: boolean
  readonly abstract: boolean
  /** false for a stub (`todo()`), undefined when no handler is linked */
  readonly implemented?: boolean
  /** whether its Domain's release binds it to code; undefined where no release was read */
  readonly bound?: boolean
  /** the HTTP routes its release serves that call it */
  readonly routes?: readonly ReleaseRoute[]
  /** its Domain's release asks to call it */
  readonly scoped?: true
  /** a handler is declared but the reading could not find its file */
  readonly unlinked?: boolean
  /** the Kernel operations its handler calls directly (`::update`, `createNode`) */
  readonly kernelCalls: readonly string[]
  /** the Class a Method is declared on, or the Classes a function's input points at */
  readonly on: readonly ClassLink[]
  /**
   * the Domain that declares it, when another one does: this Schema knows what it takes and
   * returns, and which of its own functions call it; what it does is that Domain's to say
   */
  readonly foreign?: { readonly origin: string; readonly domain: string; readonly name: string }
  readonly description?: string
  readonly input: readonly FieldLine[]
  /** `stream` when it is answered item by item; `nothing` when no value answers it */
  readonly output: ValueType & {
    readonly fields: readonly FieldLine[]
    readonly stream?: true
    readonly nothing?: true
  }
  /** the mutations its handler reaches, by id: the reading does not give their order */
  readonly changes: readonly DefinitionStep[]
  /** what those mutations require before they write, each once */
  readonly preconditions: readonly PreconditionLine[]
  readonly reads: readonly DefinitionStep[]
  readonly reaches: readonly OperationReach[]
  readonly calls: readonly CallableLink[]
  readonly calledBy: readonly CallableLink[]
  /** the Providers, by their Integration, and the Views whose code calls it */
  readonly calledFrom: readonly CallerLine[]
  readonly untold: readonly SourceGap[]
  /**
   * where its handler makes each call, with whose rights; absent where its behavior data places no
   * call (it predates placing them): whose rights it acts with is then not said
   */
  readonly sites?: readonly CallSite[]
  readonly source?: { readonly file: string; readonly line?: number }
}

/** A Provider or a View calling a function, as a page names it: by name, a link to its page. */
export interface CallerLine {
  /** its selection id: its Integration's, or the View's */
  readonly target: string
  readonly name: string
  readonly glyph: 'integration' | 'view'
}

/** A trigger as the page names it: in a few words, its cron text and zone on hover, a link. */
export interface TriggerLine {
  /** its selection id */
  readonly target: string
  readonly kind: IrTrigger['kind']
  readonly sentence: string
  readonly cron: string
  readonly timezone: string
}

/** The trigger `trigger` of the callable `key`, as the page names it. */
function triggerLine(key: string, trigger: IrTrigger): TriggerLine {
  return {
    target: triggerTargetOf(key, trigger.name),
    kind: trigger.kind,
    ...triggerWords(trigger),
  }
}

export interface DefinitionBehavior extends DefinitionStep {
  readonly kind: 'definition'
  /** the Classes its `build` names, whether or not an effect was read on each */
  readonly names: readonly ClassLink[]
  readonly usedBy: readonly CallableLink[]
  readonly source: { readonly file: string; readonly line: number }
}

/**
 * An Integration as its page reads it: by its Provider, its contract under it (`IntegrationWords`);
 * by its contract and how many Providers it may run on, each listed; or by its contract and
 * `provider unknown`.
 */
export interface IntegrationBehavior extends IntegrationWords {
  readonly kind: 'integration'
  readonly key: string
  readonly id?: string
  readonly doc?: string
  /** the name its declaration is bound to in source */
  readonly binding?: string
  /** whether its declaration was read; when not, its operations are those its users name */
  readonly declared: boolean
  /** what its Provider needs of each Environment; absent when the environment was not read */
  readonly environment?: EnvironmentNeeds
  readonly operations: readonly {
    readonly name: string
    readonly replay: readonly IntegrationReplay[]
    readonly retry: RetrySafety
    /** what another attempt may do, said in full, or that the reading cannot tell it */
    readonly meaning: string
    readonly users: readonly CallableLink[]
  }[]
  /** functions whose reading cannot tell every operation they reach */
  readonly untold: readonly CallableLink[]
  /**
   * what each Provider's code calls, by its id; none for a Provider whose calls were not read
   * (behavior data written before they were)
   */
  readonly providerCalls: Readonly<Record<string, readonly ProviderCall[]>>
  readonly source?: { readonly file: string; readonly line?: number }
}

/** A function a Provider's code calls, and where its code calls it: its `call` sites. */
export interface ProviderCall {
  readonly call: CallableLink
  readonly sites: readonly CallSite[]
}

export type Behavior = ClassBehavior | FunctionBehavior | DefinitionBehavior | IntegrationBehavior

// ── the overlay, indexed once per bundle ──

interface Index {
  /** a callable as the page names it, by its key */
  readonly callable: (key: string) => CallableLink
  readonly links: ReadonlyMap<string, HandlerLink>
  readonly definitions: ReadonlyMap<string, DefinitionLink>
  /** definition id → callable keys whose handlers reach it */
  readonly users: ReadonlyMap<string, readonly string[]>
  readonly callers: ReadonlyMap<string, readonly string[]>
  /** callable key → the Providers and the Views whose code calls it */
  readonly calledFrom: ReadonlyMap<string, readonly CallerLine[]>
}

const indexes = new WeakMap<StudioSchemaBundle, Index>()

function indexOf(bundle: StudioSchemaBundle): Index {
  let index = indexes.get(bundle)
  if (index === undefined) {
    const { handlerLinks, definitions } = bundle.overlay
    const links = new Map(handlerLinks.map((link) => [callableKeyOf(link), link]))
    index = {
      callable: (key) =>
        callableOf(key, functionKindOf(declaredCallable(bundle, key), links.get(key))),
      links,
      definitions: new Map(definitions.map((definition) => [definition.id, definition])),
      users: reachUsers(handlerLinks, (link) => link.definitions),
      callers: reachUsers(handlerLinks, (link) => link.calls),
      calledFrom: callersFrom(bundle),
    }
    indexes.set(bundle, index)
  }
  return index
}

/** Each callable the Domain's Providers and Views call, with who calls it: Providers first. */
function callersFrom(bundle: StudioSchemaBundle): Map<string, CallerLine[]> {
  const found = new Map<string, CallerLine[]>()
  const add = (keys: readonly string[] | undefined, caller: CallerLine) => {
    for (const key of new Set(keys)) found.set(key, [...(found.get(key) ?? []), caller])
  }
  for (const integration of bundle.overlay.integrations)
    for (const provider of integration.providers ?? [])
      add(provider.calls, {
        target: integrationTarget(integration.key),
        name: provider.name,
        glyph: 'integration',
      })
  for (const view of bundle.overlay.views ?? [])
    add(view.calls, { target: viewAnchor(view.slug), name: nameWords(view.slug), glyph: 'view' })
  return found
}

/** A callable as a page names it, by its key: its target, and what it runs as where that is read. */
export const callableLinkOf = (bundle: StudioSchemaBundle, key: string): CallableLink =>
  indexOf(bundle).callable(key)

/** What a callable's Schema declares of it, this Domain's or another's. */
function declaredCallable(bundle: StudioSchemaBundle, key: string): IrCallable | undefined {
  const foreign = foreignCallableOf(key)
  if (foreign !== undefined) return resolveClass(bundle, foreign.ref)?.methods[foreign.method]
  const dot = key.lastIndexOf('.')
  return dot < 0
    ? bundle.ir?.functions[key]
    : bundle.ir?.classes[key.slice(0, dot)]?.methods[key.slice(dot + 1)]
}

function callableOf(key: string, kind: FunctionKind | undefined): CallableLink {
  const foreign = foreignCallableOf(key)
  return {
    target: callableTargetOf(key),
    key,
    ...(kind === undefined ? {} : { kind }),
    ...(foreign === undefined
      ? {}
      : {
          foreign: {
            origin: foreign.ref.origin,
            domain: domainName(foreign.ref.origin),
            name: `${foreign.ref.name}.${foreign.method}`,
          },
        }),
  }
}

/** A mutation or a query as a page names it: what it opens, its id, and where its code is. */
export const definitionRef = (
  definition: Pick<DefinitionLink, 'kind' | 'id' | 'file' | 'line'>,
): DefinitionRef => ({
  target: definitionTarget(definition),
  id: definition.id,
  kind: definition.kind,
  source: { file: definition.file, line: definition.line },
})

const byKey = (left: { key: string }, right: { key: string }) => left.key.localeCompare(right.key)

// ── Behavior of a target ──

export function behaviorOf(
  bundle: StudioSchemaBundle,
  target: InspectorTarget,
  terms: Terms = NO_TERMS,
): Behavior | undefined {
  switch (target.kind) {
    case 'class':
      return classBehavior(bundle, target.ref, terms)
    case 'function':
      return functionBehavior(bundle, target, terms)
    case 'definition':
      return definitionBehavior(bundle, target.definition, terms)
    case 'integration':
      return integrationBehavior(bundle, target.integration.key)
    default:
      return undefined
  }
}

const WRITES: Partial<Record<DefinitionEffect['kind'], ChangeVerb>> = {
  create: 'create',
  update: 'update',
  delete: 'delete',
  transition: 'transition',
}

const VERB_ORDER: readonly ChangeVerb[] = [
  'create',
  'update',
  'transition',
  'link',
  'unlink',
  'delete',
]

function changeLabel(
  verb: ChangeVerb,
  name: string,
  relationship: boolean,
  terms: Terms,
  key: string,
) {
  const a = `${articleOf(name, terms.noun(key)).toLowerCase()} ${name}`
  if (relationship)
    return { create: `Make ${a} link`, update: `Update ${a} link`, delete: `Remove ${a} link` }[
      verb as 'create'
    ]
  return {
    create: `Create ${a}`,
    update: `Update ${a}`,
    transition: `Move ${a}’s state`,
    link: `Link ${a}`,
    unlink: `Unlink ${a}`,
    delete: `Delete ${a}`,
  }[verb]
}

/**
 * What changes a Class: the functions whose handlers reach a mutation that writes it, by
 * verb. A write that names one of its ancestors changes it too (`through`); an Edge written
 * with an end that accepts it links, unlinks or updates it, unless the same mutation creates
 * or deletes the Node at that end with the Edge (`edgeEndsOf`, as the canvas draws it).
 */
function classBehavior(bundle: StudioSchemaBundle, ref: IrClassRef, terms: Terms): ClassBehavior {
  const index = indexOf(bundle)
  const cls = resolveClass(bundle, ref)!
  const relationship = cls.type === 'edge'
  const self = classRefKey(ref)
  const ancestors = ancestryOfClass(bundle, cls.extendsRefs ?? []).flat()
  const ancestorOf = new Map(ancestors.map((each) => [classRefKey(each), each]))
  /**
   * How an effect's Class bears on the selected one: it names the Class (`sure`), one of its
   * ancestors, or a relationship one of whose ends it does not carry accepts it — `sure` when
   * that end accepts the Class alone.
   */
  const bearing = (definition: DefinitionLink, effect: DefinitionEffect): Bearing | undefined => {
    const named = effectClass(bundle.ir?.domain ?? '', effect.class)
    const key = classRefKey(named)
    if (key === self) return { as: 'self', sure: true }
    const ancestor = ancestorOf.get(key)
    if (ancestor !== undefined)
      return { as: 'self', sure: false, through: classLink(bundle, ancestor) }
    if (relationship) return undefined
    const ends = (edgeEndsOf(bundle, definition, effect) ?? []).flatMap((end) =>
      end.carrier === undefined ? [end.accepts.map(classRefKey)] : [],
    )
    if (ends.length === 0) return undefined
    const link = classLink(bundle, named)
    if (ends.some((keys) => keys.includes(self)))
      return {
        as: 'edge',
        edge: link,
        sure: ends.some((keys) => keys.length === 1 && keys[0] === self),
      }
    const viaAncestor = ends
      .flat()
      .map((each) => ancestorOf.get(each))
      .find((each) => each !== undefined)
    return viaAncestor === undefined
      ? undefined
      : { as: 'edge', edge: link, sure: false, through: classLink(bundle, viaAncestor) }
  }

  const groups = new Map<ChangeVerb, Map<string, Changing>>()
  const unreached = new Map<string, DefinitionRef>()
  const readers = new Set<string>()
  const moves: Move[] = []
  const untold: DefinitionRef[] = []
  for (const definition of bundle.overlay.definitions) {
    const users = index.users.get(definition.id) ?? []
    if (definition.kind === 'mutation' && (definition.gaps?.length ?? 0) > 0)
      untold.push(definitionRef(definition))
    for (const effect of definition.effects ?? []) {
      const found = bearing(definition, effect)
      if (found === undefined) continue
      const write = WRITES[effect.kind]
      if (write === undefined) {
        if (found.as === 'self') for (const user of users) readers.add(user)
        continue
      }
      const verb: ChangeVerb = found.as === 'edge' ? edgeVerb(effect) : write
      if (verb === 'transition')
        moves.push({
          effect,
          users,
          sure: found.sure,
          ...(found.through === undefined ? {} : { through: found.through }),
        })
      if (users.length === 0) unreached.set(definition.id, definitionRef(definition))
      const byFn = groups.get(verb) ?? new Map<string, Changing>()
      groups.set(verb, byFn)
      for (const user of users) {
        const entry: Changing = byFn.get(user) ?? {
          definitions: new Map(),
          relationships: new Map(),
          blocked: new Map(),
          sure: false,
        }
        if (verb === 'delete' && found.as === 'self')
          for (const meets of deletionMeets(bundle, definition, effect, BLOCKING) ?? []) {
            const relationships = entry.blocked.get(meets.outcome) ?? new Map()
            for (const link of meets.relationships) relationships.set(link.target, link)
            entry.blocked.set(meets.outcome, relationships)
          }
        entry.definitions.set(definition.id, {
          ref: definitionRef(definition),
          sure: found.sure || (entry.definitions.get(definition.id)?.sure ?? false),
        })
        if (found.as === 'edge')
          entry.relationships.set(found.edge.target, {
            link: found.edge,
            sure: found.sure || (entry.relationships.get(found.edge.target)?.sure ?? false),
          })
        entry.sure ||= found.sure
        if (found.through !== undefined) entry.through ??= found.through
        byFn.set(user, entry)
      }
    }
  }
  const changers = new Set([...groups.values()].flatMap((byFn) => [...byFn.keys()]))
  return {
    kind: 'class',
    name: ref.name,
    relationship,
    ...noCodeIn(bundle),
    ...scopesOn(bundle, ref),
    groups: VERB_ORDER.flatMap((verb) => {
      const byFn = groups.get(verb)
      if (byFn === undefined || byFn.size === 0) return []
      const entries = [...byFn.entries()]
        .map(([key, entry]) => ({ entry, by: changeBy(index, key, entry) }))
        .sort((left, right) => left.by.fn.key.localeCompare(right.by.fn.key))
      return [
        {
          verb,
          label: changeLabel(verb, ref.name, relationship, terms, self),
          by: entries.filter(({ entry }) => entry.sure).map(({ by }) => by),
          may: entries.filter(({ entry }) => !entry.sure).map(({ by }) => by),
        },
      ]
    }),
    lifecycles: lifecyclesOf(bundle, ref, moves, index),
    unreached: [...unreached.values()],
    readers: [...readers]
      .filter((key) => !changers.has(key))
      .sort()
      .map((key) => index.callable(key)),
    untold,
    methods: methodsOf(bundle, ref, index),
    functions: Object.entries(bundle.ir?.functions ?? {})
      .filter(([, fn]) => nodePathsIn(fn.input).some((each) => classRefKey(each) === self))
      .map(([name]) => index.callable(name))
      .sort(byKey),
  }
}

/** A Class's Methods: those it declares, then the contracts each base declares, nearest first. */
function methodsOf(bundle: StudioSchemaBundle, ref: IrClassRef, index: Index): MethodLine[] {
  const cls = resolveClass(bundle, ref)
  const domain = bundle.ir?.domain
  if (cls === undefined) return []
  const line = (
    owner: IrClassRef,
    name: string,
    method: IrMethod,
    from?: ClassLink,
  ): MethodLine => ({
    fn: index.callable(`${owner.name}.${name}`),
    name,
    static: method.static,
    abstract: method.abstract,
    ...(from === undefined ? {} : { from }),
    open: owner.origin === domain,
  })
  return [
    ...Object.entries(cls.methods).map(([name, method]) => line(ref, name, method)),
    ...inheritedGroupsOfClass(bundle, ref).flatMap((group) =>
      group.methods.map(({ name, method }) =>
        line(group.ref, name, method, classLink(bundle, group.ref)),
      ),
    ),
  ]
}

type Bearing =
  | { readonly as: 'self'; readonly sure: boolean; readonly through?: ClassLink }
  | {
      readonly as: 'edge'
      readonly edge: ClassLink
      readonly sure: boolean
      readonly through?: ClassLink
    }

interface Changing {
  readonly definitions: Map<string, { readonly ref: DefinitionRef; readonly sure: boolean }>
  readonly relationships: Map<string, { readonly link: ClassLink; readonly sure: boolean }>
  /** a deletion's blocking links, by outcome, then by relationship */
  readonly blocked: Map<DeletionOutcome, Map<string, ClassLink>>
  sure: boolean
  through?: ClassLink
}

interface Move {
  readonly effect: DefinitionEffect
  readonly users: readonly string[]
  readonly sure: boolean
  /** the base the effect names, when it names the Class only through one */
  readonly through?: ClassLink
}

function changeBy(index: Index, key: string, entry: Changing): ChangeBy {
  const definitions = [...entry.definitions.values()]
    .filter((each) => each.sure || !entry.sure)
    .map((each) => each.ref)
  const authority = authoritiesOf(
    index.links.get(key)?.sites,
    'mutation',
    definitions.flatMap((each) => (each.kind === 'mutation' ? [each.id] : [])),
  )
  return {
    fn: index.callable(key),
    definitions,
    relationships: [...entry.relationships.values()]
      .filter((each) => each.sure || !entry.sure)
      .map((each) => each.link),
    ...(entry.sure || entry.through === undefined ? {} : { through: entry.through }),
    ...(entry.blocked.size === 0
      ? {}
      : {
          blocked: BLOCKING.flatMap((outcome) => {
            const relationships = entry.blocked.get(outcome)
            return relationships ? [{ outcome, relationships: [...relationships.values()] }] : []
          }),
        }),
    ...(authority === undefined ? {} : { authority }),
  }
}

/**
 * The state Properties of a Class, own or inherited, with the functions that move each: a
 * transition whose source writes its `from` bears on that step alone — it makes it (`by`), or
 * may when it names the Class through a base (`base`); one that writes only its event may make
 * any step on that event (`may`, said once in `loose`); one that writes neither is untold.
 */
function lifecyclesOf(
  bundle: StudioSchemaBundle,
  ref: IrClassRef,
  moves: readonly Move[],
  index: Index,
): Lifecycle[] {
  const structure = structureOf(bundle, ref)
  if (structure === undefined) return []
  const keys = (found: readonly Move[]) =>
    [...new Set(found.flatMap((move) => move.users))].sort().map((key) => index.callable(key))
  return structure.properties.flatMap((property) => {
    if (property.state === undefined) return []
    const machine: StateMachine = property.state
    const own = moves.filter((move) => move.effect.property === property.name)
    const steps = machine.transitions.map((step): LifecycleStep => {
      const found = own.filter(
        (move) =>
          move.effect.event === step.event &&
          (move.effect.to === undefined || move.effect.to === step.to),
      )
      const written = found.filter((move) => move.effect.from === step.from)
      const by = keys(written.filter((move) => move.sure))
      const sure = new Set(by.map((each) => each.key))
      const base = new Map<string, { fn: CallableLink; through: ClassLink }>()
      for (const move of written)
        if (!move.sure && move.through !== undefined)
          for (const key of move.users)
            if (!sure.has(key)) base.set(key, { fn: index.callable(key), through: move.through })
      return {
        ...step,
        by,
        base: [...base.values()].sort((left, right) => (left.fn.key < right.fn.key ? -1 : 1)),
        may: keys(found.filter((move) => move.effect.from === undefined)).filter(
          (each) => !sure.has(each.key) && !base.has(each.key),
        ),
      }
    })
    return [
      {
        property: property.name,
        ...(machine.initial === undefined ? {} : { initial: machine.initial }),
        states: machine.states,
        steps,
        loose: looseOf(steps, own, (key) => index.callable(key)),
        untold: keys(own.filter((move) => move.effect.event === undefined)),
      },
    ]
  })
}

/**
 * The steps' `may`, said once: each function with the events it may make any step on, and
 * whether it names the Class itself or only a base, then functions sharing both grouped, in
 * the order of their first event in the machine.
 */
function looseOf(
  steps: readonly LifecycleStep[],
  moves: readonly Move[],
  link: (key: string) => CallableLink,
): LooseMoves[] {
  const events = new Map<string, Set<string>>()
  for (const step of steps)
    for (const each of step.may) {
      const found = events.get(each.key) ?? new Set<string>()
      found.add(step.event)
      events.set(each.key, found)
    }
  const groups = new Map<
    string,
    { keys: string[]; events: string[]; reason: LooseMoves['reason'] }
  >()
  for (const [key, found] of events) {
    const reason = moves.some(
      (move) => move.users.includes(key) && move.sure && move.effect.from === undefined,
    )
      ? 'event'
      : 'base'
    const ordered = [...new Set(steps.map((step) => step.event))].filter((event) =>
      found.has(event),
    )
    const id = `${reason}|${ordered.join('|')}`
    const group = groups.get(id) ?? { keys: [], events: ordered, reason }
    group.keys.push(key)
    groups.set(id, group)
  }
  return [...groups.values()].map((group) => ({
    by: group.keys.sort().map(link),
    events: group.events,
    reason: group.reason,
  }))
}

// ── a function ──

function fieldsOf(bundle: StudioSchemaBundle, schema: JsonSchema | undefined): FieldLine[] {
  return fieldChildren(schema).map(({ name, schema: field, optional }) => ({
    name,
    ...valueTypeOf(bundle, field),
    required: !optional,
    ...(typeof field.description === 'string' ? { description: field.description } : {}),
  }))
}

function outputOf(bundle: StudioSchemaBundle, callable: IrCallable): FunctionBehavior['output'] {
  const { output } = callable
  if (output.mode === 'binary') return { type: 'Binary content', kind: 'binary', fields: [] }
  const schema = output.mode === 'stream' ? output.item : output.schema
  const nothing =
    describe(schema).kind === 'unknown' &&
    schema.type === undefined &&
    schema.properties === undefined
  const value: ValueType = nothing
    ? { type: 'Nothing', kind: 'value' }
    : valueTypeOf(bundle, schema)
  return {
    ...value,
    ...(output.mode === 'stream'
      ? { type: `Stream of ${inner(value.type)}`, stream: true as const }
      : nothing
        ? { nothing: true as const }
        : {}),
    fields: fieldsOf(bundle, schema),
  }
}

/**
 * Whether an output's fields say it whole: a plain object, which its type would only name again
 * (`Object with commentId, deleted` above `commentId` and `deleted`). A list or a stream of them
 * still says what holds them.
 */
export const saidByFields = (output: FunctionBehavior['output']) =>
  output.fields.length > 0 && output.kind === 'object' && output.stream === undefined

function functionBehavior(
  bundle: StudioSchemaBundle,
  target: Extract<InspectorTarget, { kind: 'function' }>,
  terms: Terms,
): FunctionBehavior {
  const index = indexOf(bundle)
  const { link, callable: declared } = target
  const domain = bundle.ir?.domain
  const on =
    target.owner !== undefined
      ? [
          classLink(bundle, {
            origin: target.origin ?? domain ?? '',
            kind: 'class',
            name: target.owner,
          }),
        ]
      : nodePathsIn(declared.input).map((ref) => classLink(bundle, ref))
  const steps = (link?.definitions ?? []).flatMap((id) => {
    const definition = index.definitions.get(id)
    return definition === undefined ? [] : [definitionStep(bundle, definition, terms)]
  })
  const integrations = bundle.overlay.integrations
  const span =
    target.origin !== undefined
      ? undefined
      : bundle.overlay.sourceSpans[
          target.owner === undefined
            ? `function.${target.key}`
            : `class.${target.owner}.method.${target.name}`
        ]
  const file = link?.handlerFile ?? link?.wiringFile ?? span?.file
  const line =
    link?.handlerFile !== undefined
      ? link.handlerLine
      : link?.wiringFile !== undefined
        ? link.wiringLine
        : span?.startLine
  const description = span?.doc ?? declared.description
  const runsAs = functionKindOf(declared, link)
  return {
    kind: 'function',
    key: target.key,
    ...noCodeIn(bundle),
    ...(link === undefined ? {} : { flavor: link.kind, implemented: link.implemented }),
    ...releaseOfCallable(bundle, target.key, target.origin === undefined, target.abstract),
    ...(runsAs === undefined ? {} : { runsAs }),
    // another Domain's triggers start it there: this one has nothing of them to open
    triggers:
      target.origin === undefined
        ? (declared.triggers ?? []).map((trigger) => triggerLine(target.key, trigger))
        : [],
    ...(link?.unlinked === true ? { unlinked: true } : {}),
    kernelCalls: link?.kernelCalls ?? [],
    static: target.static,
    abstract: target.abstract,
    on,
    ...(target.origin === undefined
      ? {}
      : {
          foreign: {
            origin: target.origin,
            domain: domainName(target.origin),
            name: `${target.owner}.${target.name}`,
          },
        }),
    ...(description === undefined ? {} : { description }),
    input: fieldsOf(bundle, declared.input),
    output: outputOf(bundle, declared),
    changes: steps.filter((step) => step.definition.kind === 'mutation'),
    preconditions: preconditionsOf(steps),
    reads: steps.filter((step) => step.definition.kind === 'query'),
    reaches: (link?.integrations ?? []).map((reached) => {
      const call = integrationCall(integrations, reached)
      return { ...call, meaning: retryTitle(call.replay) }
    }),
    // its own Domain's first, then what it calls in other Domains
    calls: (link?.calls ?? [])
      .map((key) => index.callable(key))
      .sort(
        (left, right) =>
          Number(left.foreign !== undefined) - Number(right.foreign !== undefined) ||
          byKey(left, right),
      ),
    calledBy: (index.callers.get(target.key) ?? []).map((key) => index.callable(key)),
    calledFrom: index.calledFrom.get(target.key) ?? [],
    untold: [...(link?.integrationGaps ?? []), ...steps.flatMap((step) => step.gaps)],
    ...(link?.sites === undefined ? {} : { sites: link.sites }),
    ...(file === undefined ? {} : { source: { file, ...(line === undefined ? {} : { line }) } }),
  }
}

// ── a definition ──

function definitionStep(
  bundle: StudioSchemaBundle,
  definition: DefinitionLink,
  terms: Terms,
): DefinitionStep {
  return {
    definition: definitionRef(definition),
    ...(definition.name === undefined ? {} : { name: definition.name }),
    ...(definition.doc === undefined ? {} : { doc: definition.doc }),
    effects: (definition.effects ?? [])
      .filter(
        (effect): effect is SaidEffect =>
          effect.kind === 'read' || (definition.kind === 'mutation' && effect.kind !== 'expect'),
      )
      .map((effect) => {
        const deletion = deletionMeets(bundle, definition, effect)
        return { ...effectLine(bundle, effect, terms), ...(deletion ? { deletion } : {}) }
      }),
    preconditions:
      definition.kind === 'mutation'
        ? (definition.preconditions ?? []).map((stated) =>
            preconditionLine(bundle, definition, stated),
          )
        : [],
    gaps: definition.gaps ?? [],
  }
}

function preconditionLine(
  bundle: StudioSchemaBundle,
  definition: DefinitionLink,
  stated: DefinitionPrecondition,
): PreconditionLine {
  const domain = bundle.ir?.domain ?? ''
  return {
    kind: stated.kind,
    classes: stated.classes
      .map((key) => effectClass(domain, key))
      .filter((ref) => resolveClass(bundle, ref) !== undefined)
      .map((ref) => classLink(bundle, ref)),
    ...(stated.name === undefined ? {} : { name: stated.name }),
    terms: stated.terms,
    ...(stated.under === undefined || stated.under.length === 0 ? {} : { under: stated.under }),
    mutations: [definitionRef(definition)],
    file: stated.file,
    line: stated.line,
    ...(stated.gap === undefined ? {} : { gap: stated.gap }),
  }
}

/** A condition a precondition is stated under, as its words go around the source. */
interface ConditionWords {
  readonly lead: string
  /** absent where Studio reads no sources: the condition is then told by where it stands */
  readonly source?: string
  /** after the source: what of it the precondition waits on */
  readonly trail?: string
}

const CONDITION_LEADS: Record<PreconditionCondition['kind'], string> = {
  when: 'Only when',
  unless: 'Unless',
  each: 'Once for each of',
  caught: 'Only when',
}

/**
 * A condition in words: `Only when` `input.force`, `Unless` …, `Once for each of`
 * `input.previousTopics`, `Only when` `try { … }` `throws`.
 */
export const conditionWords = (condition: PreconditionCondition): ConditionWords => ({
  lead: CONDITION_LEADS[condition.kind],
  ...(condition.source === undefined ? {} : { source: condition.source }),
  ...(condition.kind === 'caught' ? { trail: 'throws' } : {}),
})

/**
 * The preconditions of several mutations, in the order they are met: one stated where several of
 * them reach it — a helper they share, the same line saying the same — is read once, with each.
 */
export function preconditionsOf(steps: readonly DefinitionStep[]): PreconditionLine[] {
  const found = new Map<string, PreconditionLine>()
  for (const step of steps)
    for (const line of step.preconditions) {
      const same = `${line.file}:${line.line}|${line.kind}|${JSON.stringify(line.terms)}`
      const known = found.get(same)
      found.set(
        same,
        known === undefined
          ? line
          : known.mutations.some((each) => each.id === step.definition.id)
            ? known
            : { ...known, mutations: [...known.mutations, ...line.mutations] },
      )
    }
  return [...found.values()]
}

function definitionBehavior(
  bundle: StudioSchemaBundle,
  definition: DefinitionLink,
  terms: Terms,
): DefinitionBehavior {
  const index = indexOf(bundle)
  return {
    kind: 'definition',
    ...definitionStep(bundle, definition, terms),
    names: definition.classes
      .map((name) => effectClass(bundle.ir?.domain ?? '', name))
      .filter((ref) => resolveClass(bundle, ref) !== undefined)
      .map((ref) => classLink(bundle, ref)),
    usedBy: (index.users.get(definition.id) ?? []).map((key) => index.callable(key)),
    source: { file: definition.file, line: definition.line },
  }
}

/** The order a deletion's links are read in: what stops it first, what goes with it last. */
const OUTCOMES: readonly DeletionOutcome[] = ['refused', 'untold', 'unlinked', 'detached']

/** The outcomes that stop a deletion, or may. */
const BLOCKING = ['refused', 'untold'] as const

/** The order the links a mutation unlinks itself are read in: those that would refuse it first. */
const LIFETIMES: readonly Lifetime[] = ['restrict', 'detach']

/**
 * What a mutation's deletion of a Node does to its links, by outcome, each relationship once:
 * none for any other effect, when the lifetimes are not read, or when the Node stands in none.
 * Those it unlinks itself part by lifetime, those that would refuse the deletion first.
 */
function deletionMeets(
  bundle: StudioSchemaBundle,
  definition: DefinitionLink,
  effect: DefinitionEffect,
  outcomes: readonly DeletionOutcome[] = OUTCOMES,
): DeletionMeets[] | undefined {
  const consequences = consequencesOf(bundle, definition, effect)
  if (consequences === undefined) return undefined
  const linksOf = (ends: readonly Consequence[]) =>
    [
      ...new Map(ends.map((each) => [classRefKey(each.relationship), each.relationship])).values(),
    ].map((ref) => classLink(bundle, ref))
  const meets = outcomes.flatMap((outcome): DeletionMeets[] => {
    const ends = consequences.filter((each) => each.outcome === outcome)
    if (outcome !== 'unlinked') {
      const relationships = linksOf(ends)
      return relationships.length === 0 ? [] : [{ outcome, relationships }]
    }
    // a relationship whose ends the Node may stand at both restricts when either does
    const restricting = new Set(
      ends
        .filter((each) => each.lifetime === 'restrict')
        .map((each) => classRefKey(each.relationship)),
    )
    return LIFETIMES.flatMap((lifetime): DeletionMeets[] => {
      const relationships = linksOf(
        ends.filter(
          (each) => restricting.has(classRefKey(each.relationship)) === (lifetime === 'restrict'),
        ),
      )
      return relationships.length === 0 ? [] : [{ outcome, lifetime, relationships }]
    })
  })
  return meets.length === 0 ? undefined : meets
}

/** `a Host`, `an Operation`: a Class with its article, the name opening it. */
function some(bundle: StudioSchemaBundle, terms: Terms, ref: IrClassRef): Phrase[] {
  const link = classLink(bundle, ref)
  return [
    `${articleOf(ref.name, terms.noun(classRefKey(ref))).toLowerCase()} `,
    { link, text: ref.name },
  ]
}

/** One effect in words: what the builder verb does to its Class. */
function effectLine(
  bundle: StudioSchemaBundle,
  effect: SaidEffect,
  terms: Terms = NO_TERMS,
): EffectLine {
  const ref = effectClass(bundle.ir?.domain ?? '', effect.class)
  const cls = resolveClass(bundle, ref)
  const edge = cls?.type === 'edge' && cls.endpoints !== undefined && cls.endpoints.length >= 2
  const relationship = edge ? classLink(bundle, ref) : undefined
  /** An Edge's end: its Class when it accepts one, else its role (`a requester`). */
  const endOf = (endpoint: IrEndpoint): Phrase[] => {
    const accepted = endpointRefs(endpoint)
    if (accepted.length === 1) return some(bundle, terms, accepted[0]!)
    const role = endpoint.name.replaceAll('_', ' ')
    return [`${articleOf(role, undefined).toLowerCase()} ${role}`]
  }
  const the = (): Phrase[] =>
    edge
      ? [...endOf(cls.endpoints![0]!), ' to ', ...endOf(cls.endpoints![1]!)]
      : some(bundle, terms, ref)
  const words = ((): Phrase[] => {
    switch (effect.kind) {
      case 'create':
        return edge ? ['links ', ...the()] : ['creates ', ...the()]
      case 'delete':
        return edge ? ['unlinks ', ...the()] : ['deletes ', ...the()]
      case 'update':
        return edge ? ['updates the link of ', ...the()] : ['updates ', ...the()]
      case 'transition': {
        const move =
          effect.from !== undefined && effect.to !== undefined
            ? ` from ${effect.from} to ${effect.to}`
            : effect.to !== undefined
              ? ` to ${effect.to}`
              : ''
        const on =
          effect.event === undefined
            ? ', by an event the reading cannot tell'
            : ` on ${effect.event}`
        return ['transitions ', ...some(bundle, terms, ref), `${move}${on}`]
      }
      case 'read':
        return effect.role === 'traverse' ? ['walks to ', ...the()] : ['starts at ', ...the()]
    }
  })()
  const verb = changeOf(effect.kind, edge)
  // a self relationship: both ends accept the one same Class, and only their roles tell them apart
  const endpoints = edge ? cls.endpoints!.slice(0, 2) : []
  const ends = endpoints.map((end) => endpointRefs(end))
  const self =
    ends.length === 2 &&
    ends.every((accepted) => accepted.length === 1) &&
    classRefKey(ends[0]![0]!) === classRefKey(ends[1]![0]!)
  return {
    kind: effect.kind,
    ...(verb ? { verb } : {}),
    words,
    subject: relationship ?? classLink(bundle, ref),
    ...(relationship === undefined ? {} : { relationship }),
    ...(edge
      ? {
          ends: [
            ends[0]!.map((accepted) => classLink(bundle, accepted)),
            ends[1]!.map((accepted) => classLink(bundle, accepted)),
          ] as const,
        }
      : {}),
    ...(self
      ? {
          selfRoles: [
            endpoints[0]!.name.replaceAll('_', ' '),
            endpoints[1]!.name.replaceAll('_', ' '),
          ] as const,
        }
      : {}),
    file: effect.file,
    line: effect.line,
  }
}

/** The change an effect makes, as its words say it: a link's create links, its delete unlinks. */
function changeOf(kind: SaidEffect['kind'], edge: boolean): ChangeVerb | undefined {
  if (kind === 'create') return edge ? 'link' : 'create'
  if (kind === 'delete') return edge ? 'unlink' : 'delete'
  if (kind === 'update' || kind === 'transition') return kind
  return undefined
}

// ── an Integration ──

const optionalNeeds = (environment: EnvironmentNeeds | undefined) =>
  environment === undefined ? {} : { environment }

function integrationBehavior(bundle: StudioSchemaBundle, key: string): IntegrationBehavior {
  const index = indexOf(bundle)
  const integration = bundle.overlay.integrations.find((each) => each.key === key)!
  const users = reachUsers(bundle.overlay.handlerLinks, (link) => link.integrations)
  const prefix = `${key}.`
  const names =
    integration.operations?.map((operation) => operation.name) ??
    [...users.keys()]
      .filter((each) => each.startsWith(prefix))
      .map((each) => each.slice(prefix.length))
      .sort()
  return {
    kind: 'integration',
    key,
    ...integrationWords(key, integration),
    ...(integration.id === undefined ? {} : { id: integration.id }),
    ...(integration.doc === undefined ? {} : { doc: integration.doc }),
    ...(integration.name === undefined ? {} : { binding: integration.name }),
    declared: integration.operations !== undefined,
    ...optionalNeeds(needsOf(bundle.overlay.environment, key)),
    operations: names.map((name) => {
      const replay = integration.operations?.find((each) => each.name === name)?.replay ?? []
      return {
        name,
        replay,
        retry: retrySafetyOf(replay),
        meaning: retryTitle(replay),
        users: (users.get(`${prefix}${name}`) ?? []).map((each) => index.callable(each)),
      }
    }),
    untold: bundle.overlay.handlerLinks
      .filter((link) => (link.integrationGaps?.length ?? 0) > 0)
      .map((link) => index.callable(callableKeyOf(link)))
      .sort(byKey),
    providerCalls: Object.fromEntries(
      (integration.providers ?? []).flatMap((provider) =>
        provider.calls === undefined
          ? []
          : [
              [
                provider.id,
                provider.calls.map((key) => ({
                  call: index.callable(key),
                  sites: (provider.sites ?? []).filter(
                    (site) => site.kind === 'call' && site.name === key,
                  ),
                })),
              ],
            ],
      ),
    ),
    ...(integration.file === undefined
      ? {}
      : {
          source: {
            file: integration.file,
            ...(integration.line === undefined ? {} : { line: integration.line }),
          },
        }),
  }
}

// ── counts the other lenses offer ──

/** How many functions change a Class: what the switch to Behavior counts. */
export function changersOf(behavior: ClassBehavior): number {
  return new Set(behavior.groups.flatMap((group) => group.by.map((by) => by.fn.key))).size
}

/** How many other functions may change the Class: their mutations name it only through a base or a shared end. */
export function mayChangersOf(behavior: ClassBehavior): number {
  const sure = new Set(behavior.groups.flatMap((group) => group.by.map((by) => by.fn.key)))
  return new Set(
    behavior.groups
      .flatMap((group) => group.may.map((by) => by.fn.key))
      .filter((key) => !sure.has(key)),
  ).size
}
