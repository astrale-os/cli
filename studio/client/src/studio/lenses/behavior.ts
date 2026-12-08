/**
 * Behavior lens: what happens. Three bands read left to right — External (`EXTERNAL_BAND`), the
 * functions, the graph — and no line crosses one: what starts or calls the Domain's functions,
 * and what they reach beyond them, stands left, functions (Methods and Domain functions) in the
 * middle as rows of their module, and the Classes they change right.
 * Relationships are not drawn as nodes: every Edge write is drawn as `links` or `unlinks` on each
 * end Class the same mutation does not itself create or delete, the line naming the relationship;
 * the end it does create or delete carries the Edge in that write.
 *
 * - Each external kind wears its own hue and mark on its group's header: the Triggers, the
 *   Providers, each other Domain (its own icon, its box dashed), the Views. The lines from a
 *   trigger or a View wear its box's hue too (`CallerBox`). A Class of another Domain, the
 *   Kernel's included, stands in the graph in that Domain's frame, led by its icon.
 * - Every card carries its answer: a Class counts the functions behind each verb, an
 *   Integration leads with the Provider its runtime declares, marked by its icon or initials,
 *   its contract under it (its contract, then how many Providers it may run on, their marks
 *   stacked, or `provider unknown` where none is declared), its operations as rows, each with
 *   what another attempt may do; a module counts its functions; a
 *   function's row wears a dot per verb and a plug when it calls an Integration.
 * - At rest a function links straight to what it changes, one link per verb, its mutations
 *   folded into the link; the canvas carries them as one ribbon per module and target. A
 *   focus on a function or a mutation, or the `mutations` option, draws the mutations
 *   between, in a column of their own.
 * - A function links once to each Integration it calls, naming the operations it calls; the
 *   link warns when another attempt may repeat one of them.
 * - A target most functions reach is a hub: its links are ambient, and its card says so.
 * - A call between functions is a mark on the caller, drawn while lit; a call into another
 *   Domain is drawn at rest, to that Domain's box in the External band.
 * - What an Integration's Providers call is drawn from its card as a function's calls are; one
 *   whose Providers call another Domain is drawn whatever reaches it. Where the reading cannot
 *   tell all they call, the card says `calls: can't tell`, why on hover.
 * - Each View whose code calls a function is a row of the Views box, in the External band, never
 *   among the functions: each of its calls is drawn at rest, a line to each function it calls,
 *   faint until lit where the Views call many (`VIEW_CALLS_AT_REST`).
 * - What starts a function with no caller — a schedule — is a row of the Triggers box, in the
 *   External band, said in a few words and linked to the function it starts; the function
 *   wears a solid clock after its name. Its cron text and zone are read on hover.
 * - What the source reading cannot follow is said on the node ("can't tell"), never left out.
 * - A mutation the Domain declares and no function's handler reaches is listed and, with the
 *   mutations drawn, stands in their column saying so: nothing leads to it.
 * - A Publication's bundle holds no handler sources: each function links instead to what its
 *   declaration names — the Class a Method works on, the Classes its input and its output
 *   name — and no row says it cannot tell what nothing reads (the level says so once).
 *
 * Read from the source overlay — handler links, each definition's effects, Integration
 * declarations — and the Schema for what an Edge's ends accept and what a signature names.
 *
 * Options:
 * - `mutations` draws every mutation between the functions that use it and what it changes.
 * - `reads` also draws what each function reads, dashed.
 * - `calls` draws every call between functions.
 */

import type { ReleaseRoute } from '@shared/contracts/release'
import type {
  DefinitionEffect,
  DefinitionLink,
  HandlerLink,
  IntegrationLink,
  IrCallable,
  IrClass,
  IrTrigger,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

import { callableOutputSchema, nodePathsIn } from '@shared/contracts/schema'
import { noBehaviorOf } from '@shared/contracts/source'
import { domainIconOf } from '@shared/schema/domain-icon'
import { classRefKey, type IrClassRef } from '@shared/schema/identity'

import { FUNCTION_KIND_WORDS, type FunctionKind, functionKindOf } from '@/lib/callable'
import { viewAnchor } from '@/lib/views'

import type {
  LensOption,
  LensOptions,
  Scene,
  SceneBadge,
  SceneEntry,
  SceneFold,
  SceneGroup,
  SceneLink,
  SceneNode,
  SceneRow,
  SceneSign,
  SceneTally,
  SceneTone,
  VerbTone,
} from '../scene/types'

import { counted, domainName, joined, originShort } from '../project/words'
import { listed } from '../scene/types'
import { callableKeyOf, effectClass, foreignCallableOf } from '../schema/definitions'
import { type EnvironmentNeeds, needsLabel, needsOf, needsTitle } from '../schema/environment'
import { isKernelClass, KERNEL_ORIGIN, lineage, resolveClass } from '../schema/inheritance'
import {
  callWords,
  integrationCall,
  integrationTarget,
  integrationWords,
  PROVIDER_HUE,
  providerMarks,
  providerRank,
  RETRY_MARKS,
  retrySafetyOf,
  retryTitle,
} from '../schema/integrations'
import { moduleHues, moduleLabel, moduleOfMember } from '../schema/modules'
import {
  TRIGGER_GLYPH,
  TRIGGER_HUE,
  TRIGGER_KIND_WORDS,
  triggerHint,
  triggersMark,
  triggerTargetOf,
  triggerWords,
} from '../schema/triggers'
import { NO_BEHAVIOR_DATA_HINT, PROVIDER_CALLS_UNREAD } from '../states'
import { consequencesOf } from './deletion'
import { nameWords } from './pages'
import { classIcon, classTarget, endpointRefs } from './structure'
import { VIEW_HUE } from './views'

export const BEHAVIOR_OPTIONS: LensOption[] = [
  {
    id: 'mutations',
    label: 'Mutations',
    description:
      'Draw every mutation between the functions that use it and what it changes; off, only the selected function’s',
    default: false,
    icon: 'mutations',
  },
  {
    id: 'reads',
    label: 'Reads',
    description: 'Also draw the Classes each function reads, dashed',
    default: false,
    icon: 'reads',
  },
  {
    id: 'calls',
    label: 'Calls',
    description: 'Draw every call between functions; off, only the selected function’s',
    default: false,
    icon: 'calls',
  },
]

/**
 * The columns the flow reads in, left to right: what is external to the functions (the
 * triggers, the Providers, the functions of other Domains this one calls, the Views), functions,
 * mutations, the graph.
 */
const COLUMN = { external: 0, functions: 1, mutations: 2, changed: 3 } as const

/**
 * The heading of the band left of the functions: what starts or calls them, and what they reach
 * beyond the Domain. Never `Integrations`, a name a Domain bears too, nor one kind of what stands
 * there.
 */
const EXTERNAL_BAND = 'External'

/** The bands' headings: what each one holds. */
const BANDS = [
  { column: COLUMN.external, label: EXTERNAL_BAND },
  { column: COLUMN.functions, label: 'Functions' },
  { column: COLUMN.changed, label: 'Graph' },
]

/** A function of another Domain, as the Index and the canvas name its kind. */
const FOREIGN_KIND = 'foreign function'
/** The box of another Domain's functions this one calls. */
const foreignGroup = (origin: string) => `domain.${origin}`
/** The frame of another Domain's Classes, the Kernel's included, in the graph. */
const foreignClasses = (origin: string) => `domain.${origin}.classes`

/** Views' calls into the Domain's own functions beyond this many are faint until lit. */
const VIEW_CALLS_AT_REST = 8

/** A target reached by this share of the functions, and by at least `HUB_LEAST`, is a hub. */
const HUB_SHARE = 0.5
const HUB_LEAST = 16

/** The change a write makes to a Class. */
export type ChangeVerb = 'create' | 'update' | 'delete' | 'transition' | 'link' | 'unlink'

/** What a link says, as its label reads. */
export const VERB_WORDS: Record<ChangeVerb, string> = {
  create: 'creates',
  update: 'updates',
  delete: 'deletes',
  transition: 'transitions',
  link: 'links',
  unlink: 'unlinks',
}

/** What a Class's tally says each verb did to it, before `by N`. */
const VERB_PASSIVE: Record<ChangeVerb, string> = {
  create: 'created',
  update: 'updated',
  delete: 'deleted',
  transition: 'transitioned',
  link: 'linked',
  unlink: 'unlinked',
}

/** The order changes are listed in: deletion last. */
export const VERB_ORDER: readonly ChangeVerb[] = [
  'create',
  'update',
  'transition',
  'link',
  'unlink',
  'delete',
]

/** What one mutation does to one end: a Class, or every Class a union end accepts. */
interface Change {
  verb: ChangeVerb
  /**
   * The Kernel does it, not the mutation: a link that goes with a Node the mutation deletes
   * (`detach`), unlinked from the Classes at its other end.
   */
  consequence?: true
  /** the Class nodes it lands on, by selection id, sorted */
  nodes: string[]
  /** the relationships written there, by selection id: linked, unlinked, or created or deleted with the Node */
  relationships: string[]
  /** a transition's states, `from → to` or `→ to`, where the reading tells them */
  moves: string[]
}

interface MutationModel {
  /** `mutation.<id>` */
  id: string
  definition: DefinitionLink
  label: string
  changes: Change[]
  /** what its deletions do besides, as the Kernel's lifetimes say: the links that go with them */
  consequences: Change[]
  /** where the reading cannot tell what it does */
  gaps: string[]
}

export interface FunctionModel {
  /** `function.<Class>.<method>` or `function.<name>` */
  id: string
  /** `Class.method` or the function's name, as handlers key it */
  key: string
  label: string
  /** the Class a Method is declared on */
  owner?: string
  module: string
  link?: HandlerLink
  /** undefined where nothing tells (`functionKindOf`) */
  kind?: FunctionKind
  /** what its contract declares starts it with no caller, in its order */
  triggers: readonly IrTrigger[]
  abstract: boolean
  /** the mutations its handler reaches, by selection id, in the handler's order */
  mutations: string[]
  /** the Class nodes it reads, by selection id */
  reads: string[]
  /** the Integration operations it reaches, `key.operation` */
  calls: string[]
  /** the functions it calls, by selection id: its Domain's, and other Domains' (`foreign`) */
  callees: string[]
  /** where the reading cannot tell what it does */
  gaps: string[]
  /**
   * the Class nodes its declaration names, by selection id: read only from a bundle with no
   * handler sources, where it is all that says what the function reaches
   */
  names?: Signature
  /**
   * whether its Domain's release binds it to code (`StudioSchemaBundle.release`); absent where no
   * release was read, and for an abstract Method, which no release binds
   */
  bound?: boolean
  /** the HTTP routes its release serves that call it; absent where no route was read */
  routes?: ReleaseRoute[]
  /** its release asks to call it */
  scoped?: true
}

/** What a function's declaration names, by selection id: true whatever its handler does. */
interface Signature {
  /** the Class a Method is declared on */
  on?: string
  /** the Classes its input points at */
  input: string[]
  /** the Classes its output points at */
  output: string[]
}

export interface BehaviorModel {
  domain: string
  /** whether the bundle holds the handler sources what a function does is read from */
  handlers: boolean
  functions: FunctionModel[]
  /** every mutation the Domain declares or a function reaches */
  mutations: ReadonlyMap<string, MutationModel>
  /**
   * the declared mutations no function's handler reaches, by selection id, by name; none
   * when the bundle holds no handler sources, where what uses a mutation cannot be told
   */
  unused: readonly string[]
  /** every Class a change, a read or a signature lands on, and every relationship written, by selection id */
  classes: ReadonlyMap<string, IrClassRef>
  /** every Integration declared or reached, by key; absent when only reached */
  integrations: ReadonlyMap<string, IntegrationLink | undefined>
  /**
   * every Method of another Domain a function, a Provider or a View calls, or its release asks to
   * call, by selection id
   */
  foreign: ReadonlyMap<string, ForeignFunction>
  /**
   * the functions each Integration's Providers call, by its key: by selection id, its Domain's and
   * other Domains' (`foreign`), each once; none for an Integration whose Providers call none, or
   * whose calls were not read
   */
  providerCalls: ReadonlyMap<string, readonly string[]>
  /** the Views whose code the behavior data reads, in slug order */
  views: readonly ViewCalls[]
  /** the Classes its release asks scopes on, by selection id: the operations asked */
  scopes: ReadonlyMap<string, readonly string[]>
}

/** A View of the Domain, as the behavior data reads its code: what it calls. */
interface ViewCalls {
  /** `view.<slug>` */
  id: string
  slug: string
  /** the functions it calls, by selection id: its Domain's, and other Domains' (`foreign`) */
  callees: string[]
  /** where the reading cannot tell what it calls */
  gaps: string[]
}

/** A Method of another Domain's Class that a function, a Provider or a View of this one calls. */
interface ForeignFunction {
  /** `function.<origin>:class.<Class>.<method>` */
  id: string
  /** the Class it is declared on */
  owner: IrClassRef
  method: string
  kind?: FunctionKind
  triggers: readonly IrTrigger[]
  /** the Domain's release asks to call it */
  scoped?: true
}

const WRITES: ReadonlySet<DefinitionEffect['kind']> = new Set([
  'create',
  'update',
  'delete',
  'transition',
])

/** A relationship as a mark names it: bare at home, with its Domain elsewhere. */
function relationshipName(ref: IrClassRef, domain: string): string {
  return ref.origin === domain ? ref.name : `${originShort(ref.origin)}.${ref.name}`
}

function moveOf(effect: DefinitionEffect): string | undefined {
  if (effect.to === undefined) return undefined
  return effect.from === undefined ? `→ ${effect.to}` : `${effect.from} → ${effect.to}`
}

/** One end of an Edge a mutation writes. */
interface EdgeEnd {
  /** the Classes the end accepts */
  readonly accepts: readonly IrClassRef[]
  /** the Node write of the same mutation that creates (deletes) the Node at this end with the Edge */
  readonly carrier?: DefinitionEffect
}

/**
 * The ends of the Edge `effect` writes, in endpoint order, or nothing when it writes no Edge. An
 * end the same mutation creates (deletes) a Node of — a Class the end accepts, or one extending
 * it — is carried by that Node write, which carries one end of each Edge at most: a self
 * relationship written with one Node of its Class so carries one end, not both. Every other end
 * is linked (unlinked; updated, for an Edge update) as every Class it accepts.
 */
export function edgeEndsOf(
  bundle: StudioSchemaBundle,
  definition: DefinitionLink,
  effect: DefinitionEffect,
): EdgeEnd[] | undefined {
  const domain = bundle.ir!.domain
  const member = resolveClass(bundle, effectClass(domain, effect.class))
  if (member?.type !== 'edge') return undefined
  const writes =
    effect.kind === 'create' || effect.kind === 'delete'
      ? (definition.effects ?? []).flatMap((other) => {
          if (other.kind !== effect.kind) return []
          const ref = effectClass(domain, other.class)
          return resolveClass(bundle, ref)?.type === 'node'
            ? [{ effect: other, lineage: lineage(bundle, ref) }]
            : []
        })
      : []
  const carried = new Set<DefinitionEffect>()
  return (member.endpoints ?? []).flatMap((endpoint): EdgeEnd[] => {
    const accepts = endpointRefs(endpoint)
    if (accepts.length === 0) return []
    const carrier = writes.find(
      (write) =>
        !carried.has(write.effect) &&
        accepts.some((accepted) => write.lineage.has(classRefKey(accepted))),
    )?.effect
    if (carrier) carried.add(carrier)
    return [{ accepts, ...(carrier ? { carrier } : {}) }]
  })
}

/** What an Edge write does to an end it does not carry: links, unlinks, else updates. */
export function edgeVerb(effect: DefinitionEffect): 'link' | 'unlink' | 'update' {
  return effect.kind === 'create' ? 'link' : effect.kind === 'delete' ? 'unlink' : 'update'
}

/**
 * What a mutation changes, from its effects. A Node write lands on its Class. Every Edge write
 * lands on each of its ends (`edgeEndsOf`): an end a Node write of the mutation carries is part of
 * that write; every other is linked, unlinked or updated, the relationship named.
 */
function changesOf(
  bundle: StudioSchemaBundle,
  definition: DefinitionLink,
  classes: Map<string, IrClassRef>,
): { changes: Change[]; consequences: Change[]; gaps: string[] } {
  const domain = bundle.ir!.domain
  const gaps = (definition.gaps ?? []).map((gap) => gap.reason)
  const writes = (definition.effects ?? []).flatMap((effect) => {
    if (!WRITES.has(effect.kind)) return []
    const ref = effectClass(domain, effect.class)
    const member = resolveClass(bundle, ref)
    if (!member) {
      gaps.push(`${effect.class} isn’t in the Schema`)
      return []
    }
    return [{ effect, ref, member }]
  })

  const changes = new Map<string, Change>()
  const land = (verb: ChangeVerb, refs: readonly IrClassRef[]): Change => {
    const nodes = [...new Set(refs.map((ref) => classTarget(ref, domain)))].sort()
    for (const ref of refs) classes.set(classTarget(ref, domain), ref)
    const key = `${verb}|${nodes.join(',')}`
    const found = changes.get(key)
    if (found) return found
    const change: Change = { verb, nodes, relationships: [], moves: [] }
    changes.set(key, change)
    return change
  }
  const nodeWrites = new Map<DefinitionEffect, Change>()
  for (const { effect, ref, member } of writes) {
    if (member.type !== 'node') continue
    const change = land(effect.kind as ChangeVerb, [ref])
    const move = effect.kind === 'transition' ? moveOf(effect) : undefined
    if (move && !change.moves.includes(move)) change.moves.push(move)
    nodeWrites.set(effect, change)
  }
  for (const { effect, ref, member } of writes) {
    if (member.type !== 'edge') continue
    const relationship = classTarget(ref, domain)
    classes.set(relationship, ref)
    for (const end of edgeEndsOf(bundle, definition, effect) ?? []) {
      const change =
        (end.carrier && nodeWrites.get(end.carrier)) || land(edgeVerb(effect), end.accepts)
      if (!change.relationships.includes(relationship)) change.relationships.push(relationship)
    }
  }
  // The links that go with each Node it deletes, unlinked from the Classes at their other end.
  const consequences = new Map<string, Change>()
  for (const { effect, member } of writes) {
    if (member.type !== 'node' || effect.kind !== 'delete') continue
    for (const end of consequencesOf(bundle, definition, effect) ?? []) {
      if (end.outcome !== 'detached') continue
      const nodes = [...new Set(end.others.map((ref) => classTarget(ref, domain)))].sort()
      for (const ref of end.others) classes.set(classTarget(ref, domain), ref)
      const relationship = classTarget(end.relationship, domain)
      classes.set(relationship, end.relationship)
      const key = nodes.join(',')
      const change = consequences.get(key) ?? {
        verb: 'unlink' as const,
        consequence: true as const,
        nodes,
        relationships: [],
        moves: [],
      }
      if (!change.relationships.includes(relationship)) change.relationships.push(relationship)
      consequences.set(key, change)
    }
  }
  const ordered = (list: Iterable<Change>) =>
    [...list].sort(
      (left, right) =>
        VERB_ORDER.indexOf(left.verb) - VERB_ORDER.indexOf(right.verb) ||
        left.nodes.join(',').localeCompare(right.nodes.join(',')),
    )
  return { changes: ordered(changes.values()), consequences: ordered(consequences.values()), gaps }
}

/** A mutation that states preconditions, marked with their count: read from source, not checked. */
function preconditionSigns(mutation: MutationModel): SceneSign[] {
  const stated = mutation.definition.preconditions?.length ?? 0
  if (stated === 0) return []
  return [
    {
      shape: 'glyph',
      glyph: 'precondition',
      text: String(stated),
      tone: 'what',
      title: `${counted(stated, 'precondition')}, read from source, not checked`,
    },
  ]
}

/**
 * Whether a bundle holds what its functions read, write and call: read from its handler sources, or
 * the behavior data its deployment serves. One with neither (`noBehaviorOf`) holds its Schema only.
 */
function readsHandlers(bundle: StudioSchemaBundle): boolean {
  return noBehaviorOf(bundle) === undefined
}

const models = new WeakMap<StudioSchemaBundle, BehaviorModel>()

/** What every function of the Domain does, read once per bundle. */
export function behaviorModel(bundle: StudioSchemaBundle): BehaviorModel {
  const cached = models.get(bundle)
  if (cached) return cached
  const ir = bundle.ir!
  const domain = ir.domain
  const overlay = bundle.overlay
  const definitions = new Map(overlay.definitions.map((definition) => [definition.id, definition]))
  const classes = new Map<string, IrClassRef>()
  const mutations = new Map<string, MutationModel>()
  const mutationOf = (definition: DefinitionLink): MutationModel => {
    const id = `mutation.${definition.id}`
    const found = mutations.get(id)
    if (found) return found
    const model = {
      id,
      definition,
      label: definition.name ?? definition.id,
      ...changesOf(bundle, definition, classes),
    }
    mutations.set(id, model)
    return model
  }

  const sourced = readsHandlers(bundle)
  const handlers = new Map(overlay.handlerLinks.map((link) => [callableKeyOf(link), link]))
  const release = bundle.release
  const bound = release ? new Set(release.implemented) : undefined
  const scopedCalls = new Set(
    release?.scopes.flatMap((scope) => (scope.kind === 'call' ? [scope.callable] : [])),
  )
  const callables: {
    key: string
    owner?: string
    name: string
    member?: IrClass
    declared: IrCallable
    abstract: boolean
  }[] = [
    ...Object.entries(ir.classes).flatMap(([owner, member]) =>
      Object.entries(member.methods).map(([name, method]) => ({
        key: `${owner}.${name}`,
        owner,
        name,
        member,
        declared: method,
        abstract: method.abstract,
      })),
    ),
    ...Object.entries(ir.functions).map(([name, fn]) => ({
      key: name,
      name,
      declared: fn,
      abstract: false,
    })),
  ]
  // The Class nodes a signature names, by selection id, each kept for its card.
  const nodesOf = (refs: readonly IrClassRef[]) =>
    refs.flatMap((ref) => {
      if (resolveClass(bundle, ref)?.type !== 'node') return []
      const target = classTarget(ref, domain)
      classes.set(target, ref)
      return [target]
    })

  const functions = callables.map((callable): FunctionModel => {
    const { key, owner, name, member, declared, abstract } = callable
    const link = handlers.get(key)
    const gaps: string[] = []
    if (!link && !abstract && sourced) gaps.push('no handler found')
    if (link?.unlinked) gaps.push('handler file not found')
    for (const gap of link?.integrationGaps ?? []) gaps.push(gap.reason)
    const used: string[] = []
    const reads = new Set<string>()
    for (const id of link?.definitions ?? []) {
      const definition = definitions.get(id)
      if (!definition) {
        gaps.push(`it calls ${id}, which wasn’t found`)
        continue
      }
      for (const effect of definition.effects ?? []) {
        if (effect.kind !== 'read' && effect.kind !== 'expect') continue
        const ref = effectClass(domain, effect.class)
        const member = resolveClass(bundle, ref)
        // a read the Schemas read cannot place is said, not left out
        if (member === undefined)
          gaps.push(`it reads ${effect.class}, which isn’t in the Schemas read`)
        if (member?.type !== 'node') continue
        const target = classTarget(ref, domain)
        reads.add(target)
        classes.set(target, ref)
      }
      if (definition.kind !== 'mutation') continue
      const mutation = mutationOf(definition)
      used.push(mutation.id)
      for (const gap of mutation.gaps) gaps.push(`${mutation.label}: ${gap}`)
    }
    return {
      id: `function.${key}`,
      key,
      label: name,
      ...(owner ? { owner } : {}),
      module: owner
        ? moduleOfMember(bundle, member?.type === 'edge' ? 'edge' : 'class', owner)
        : moduleOfMember(bundle, 'function', name),
      ...(link ? { link } : {}),
      ...kindOf(declared, link),
      abstract,
      mutations: used,
      reads: [...reads].sort(),
      calls: [...new Set(link?.integrations ?? [])].sort(),
      callees: [...new Set(link?.calls ?? [])].sort().map((callee) => `function.${callee}`),
      gaps,
      ...(bound && !abstract ? { bound: bound.has(key) } : {}),
      ...(release?.routes
        ? { routes: release.routes.filter((route) => route.callable === key) }
        : {}),
      ...(scopedCalls.has(key) ? { scoped: true as const } : {}),
      ...(sourced
        ? {}
        : {
            names: {
              ...(member?.type === 'node' ? { on: nodesOf([member.ref])[0] } : {}),
              input: nodesOf(nodePathsIn(declared.input)),
              output: nodesOf(nodePathsIn(callableOutputSchema(declared))),
            },
          }),
    }
  })
  functions.sort(
    (left, right) => left.module.localeCompare(right.module) || left.key.localeCompare(right.key),
  )

  const integrations = new Map<string, IntegrationLink | undefined>(
    overlay.integrations.map((integration) => [integration.key, integration]),
  )
  for (const fn of functions) {
    for (const call of fn.calls) {
      const key = call.slice(0, call.lastIndexOf('.'))
      if (!integrations.has(key)) integrations.set(key, undefined)
    }
  }

  // A mutation no handler reaches is still the Domain's: it is read like the others.
  const reached = new Set(functions.flatMap((fn) => fn.mutations))
  const unused = sourced
    ? overlay.definitions
        .filter((definition) => definition.kind === 'mutation')
        .map(mutationOf)
        .filter((mutation) => !reached.has(mutation.id))
        .sort((left, right) => left.label.localeCompare(right.label))
        .map((mutation) => mutation.id)
    : []

  const calleesOf = (keys: readonly string[]) =>
    [...new Set(keys)].sort().map((callee) => `function.${callee}`)
  const providerCalls = new Map<string, string[]>()
  for (const integration of overlay.integrations) {
    const callees = calleesOf(
      (integration.providers ?? []).flatMap((provider) => provider.calls ?? []),
    )
    if (callees.length > 0) providerCalls.set(integration.key, callees)
  }
  const views = (overlay.views ?? []).map((view): ViewCalls => ({
    id: viewAnchor(view.slug),
    slug: view.slug,
    callees: calleesOf(view.calls),
    gaps: view.gaps.map((gap) => gap.reason),
  }))

  const foreign = new Map<string, ForeignFunction>()
  const callers = [
    ...functions.map((fn) => fn.callees),
    ...providerCalls.values(),
    ...views.map((view) => view.callees),
  ]
  for (const id of callers.flat()) {
    const called = foreignCallableOf(id.slice('function.'.length))
    if (!called || foreign.has(id)) continue
    const declared = resolveClass(bundle, called.ref)?.methods[called.method]
    foreign.set(id, { id, owner: called.ref, method: called.method, ...kindOf(declared) })
  }
  // what its release asks to call of another Domain, called or not
  for (const callable of scopedCalls) {
    const called = foreignCallableOf(callable)
    if (!called) continue
    const id = `function.${callable}`
    const declared = resolveClass(bundle, called.ref)?.methods[called.method]
    foreign.set(id, {
      ...(foreign.get(id) ?? { id, owner: called.ref, method: called.method, ...kindOf(declared) }),
      scoped: true,
    })
  }

  // the Classes its release asks scopes on, the Domain's own and others'
  const scopes = new Map<string, readonly string[]>()
  for (const scope of release?.scopes ?? []) {
    if (scope.kind !== 'class') continue
    const ref: IrClassRef = { kind: 'class', ...scope.class }
    if (resolveClass(bundle, ref)?.type === 'edge') continue
    const target = classTarget(ref, domain)
    classes.set(target, ref)
    scopes.set(target, [...new Set([...(scopes.get(target) ?? []), ...scope.operations])])
  }

  const model = {
    domain,
    handlers: sourced,
    functions,
    mutations,
    unused,
    classes,
    integrations,
    foreign,
    providerCalls,
    views,
    scopes,
  }
  models.set(bundle, model)
  return model
}

/** Every Class node a function's declaration names, by selection id, each once. */
function namedBy({ names }: FunctionModel): string[] {
  if (names === undefined) return []
  const { on, input, output } = names
  return [...new Set([...(on === undefined ? [] : [on]), ...input, ...output])]
}

/** What a function's declaration says of `node`: `works on`, `input`, `output`, as they apply. */
function signatureWords({ names }: FunctionModel, node: string): string {
  if (names === undefined) return ''
  return [
    ...(names.on === node ? ['works on'] : []),
    ...(names.input.includes(node) ? ['input'] : []),
    ...(names.output.includes(node) ? ['output'] : []),
  ].join(' · ')
}

/** Every Class node a function changes, through any of its mutations, by selection id. */
function changedBy(model: BehaviorModel, fn: FunctionModel): string[] {
  return [
    ...new Set(
      fn.mutations.flatMap(
        (id) => model.mutations.get(id)?.changes.flatMap((change) => change.nodes) ?? [],
      ),
    ),
  ].sort()
}

/**
 * The focus that changes what the lens draws, from what is selected: a function that uses a
 * mutation, or a mutation. With every mutation drawn, none does.
 */
export function behaviorFocus(
  bundle: StudioSchemaBundle,
  options: LensOptions,
  selected: string | undefined,
): string | undefined {
  if (!selected || options.mutations === true || !bundle.ir) return undefined
  const model = behaviorModel(bundle)
  if (selected.startsWith('function.'))
    return model.functions.find((fn) => fn.id === selected)?.mutations.length ? selected : undefined
  if (selected.startsWith('mutation.')) return model.mutations.has(selected) ? selected : undefined
  return undefined
}

const operationOf = (call: string) => {
  const dot = call.lastIndexOf('.')
  return { key: call.slice(0, dot), name: call.slice(dot + 1) }
}

/** A Class as a mark names it: bare at home, with its Domain elsewhere. */
const className = (model: BehaviorModel, id: string) => {
  const ref = model.classes.get(id)
  return ref ? relationshipName(ref, model.domain) : id
}

/** A callable's kind, and what starts it with no caller. */
function kindOf(
  declared: IrCallable | undefined,
  link?: HandlerLink,
): Pick<FunctionModel, 'kind' | 'triggers'> {
  const kind = functionKindOf(declared, link)
  return { ...(kind ? { kind } : {}), triggers: declared?.triggers ?? [] }
}

/**
 * The marks around a function's name: its kind before it, none where nothing tells its kind (its
 * place stays empty), a solid clock after it when a schedule starts it.
 */
function kindMarks({
  kind,
  triggers,
}: Pick<FunctionModel, 'kind' | 'triggers'>): Pick<SceneNode, 'icon' | 'nameMark'> {
  const mark = triggersMark(triggers)
  return {
    icon: kind ? { glyph: kind, title: FUNCTION_KIND_WORDS[kind] } : {},
    ...(mark ? { nameMark: mark } : {}),
  }
}

/**
 * A box of the External band whose rows start or call the Domain's functions, in its own token:
 * the box wears its hue, and every line from one of its rows its tone, at rest as lit, so which
 * functions a trigger starts, or a View calls, reads at a glance. The Providers' lines, and
 * another Domain's, say what they call, as a function's do.
 */
interface CallerBox {
  /** its box, but for what it holds, counted */
  group: Omit<SceneGroup, 'caption'>
  /** the tone each line from one of its rows wears */
  tone: SceneTone
}

/** The box of the Domain's triggers. */
const TRIGGERS: CallerBox = {
  group: {
    id: 'triggers',
    label: 'Triggers',
    hue: TRIGGER_HUE,
    glyph: TRIGGER_GLYPH.schedule,
    members: 'rows',
  },
  tone: 'trigger',
}
const TRIGGER_KIND = 'trigger'

/** The box of the Domain's Views that call functions. */
const VIEWS: CallerBox = {
  group: { id: 'views', label: 'Views', hue: VIEW_HUE, glyph: 'view', members: 'rows' },
  tone: 'view-call',
}
const VIEW_KIND = 'view'

/** The frame of the Integrations the functions reach, each card led by its Provider. */
const PROVIDERS_GROUP = 'providers'
const PROVIDERS_LABEL = 'Providers'

/** Who of the Domain calls a function, by kind. */
interface Callers {
  functions: number
  providers: number
  views: number
}

/** Who of the Domain calls a function, in words: `2 functions and 1 Provider`. */
function callersWords({ functions, providers, views }: Callers): string {
  const parts = [
    ...(functions > 0 ? [counted(functions, 'function')] : []),
    ...(providers > 0 ? [counted(providers, 'Provider')] : []),
    ...(views > 0 ? [counted(views, 'View')] : []),
  ]
  return joined(parts)
}

/** A function its Domain's release binds no code to. */
const DECLARED_ONLY: SceneSign = {
  shape: 'text',
  text: 'declared only',
  tone: 'muted',
  title: 'No code in its release',
}

/** A route as it reads: its method, then its path where its host is the deployment's. */
export function routeWords(route: Pick<ReleaseRoute, 'method' | 'href'>): string {
  let place = route.href
  try {
    place = new URL(route.href).pathname
  } catch {}
  return `${route.method === '*' ? 'ANY' : route.method} ${place}`
}

function functionBadges(fn: FunctionModel): SceneBadge[] {
  const badges: SceneBadge[] = []
  if (fn.abstract) badges.push({ label: 'abstract' })
  if (fn.link && !fn.link.implemented) badges.push({ label: 'not implemented' })
  if (fn.gaps.length > 0)
    badges.push({ label: 'can’t tell', tone: 'warning', title: fn.gaps.join('\n') })
  return badges
}

/** Each verb a function's mutations do, in verb order, to the Class nodes it lands on. */
function verbsOf(model: BehaviorModel, fn: FunctionModel): Map<ChangeVerb, Set<string>> {
  const verbs = new Map<ChangeVerb, Set<string>>()
  for (const id of fn.mutations)
    for (const change of model.mutations.get(id)?.changes ?? [])
      for (const node of change.nodes)
        verbs.set(change.verb, (verbs.get(change.verb) ?? new Set()).add(node))
  return new Map(
    VERB_ORDER.filter((verb) => verbs.has(verb)).map((verb) => [verb, verbs.get(verb)!]),
  )
}

/** The Integration operations a function calls another attempt may repeat. */
function unsafeOf(model: BehaviorModel, calls: readonly string[]): string[] {
  return calls.filter((call) => {
    const { key, name } = operationOf(call)
    return model.integrations
      .get(key)
      ?.operations?.find((operation) => operation.name === name)
      ?.replay?.includes('unsafe')
  })
}

/** A called function in words: `Class.method`, of its Domain when it is another one's. */
function calleeWords(model: BehaviorModel, callee: string): string {
  const foreign = model.foreign.get(callee)
  return foreign
    ? `${foreign.owner.name}.${foreign.method} of ${domainName(foreign.owner.origin)}`
    : callee.slice('function.'.length)
}

/** The functions a caller calls, as the sign on its row: how many, each named on hover. */
function callsSign(model: BehaviorModel, callees: readonly string[]): SceneSign {
  return {
    shape: 'text',
    text: `calls ${callees.length}`,
    tone: 'call',
    title: `calls ${listed(callees.map((callee) => calleeWords(model, callee)))}`,
  }
}

/**
 * The marks a function's row wears: a dot per verb, a plug when it reaches an Integration,
 * the functions it calls, and "can't tell" where the reading cannot follow it.
 */
function functionSigns(
  model: BehaviorModel,
  fn: FunctionModel,
  callees: readonly string[],
): SceneSign[] {
  const signs: SceneSign[] = [...verbsOf(model, fn)].map(([verb, nodes]) => ({
    shape: 'dot',
    tone: verb as VerbTone,
    title: `${VERB_WORDS[verb]} ${listed([...nodes].map((node) => className(model, node)))}`,
  }))
  if (fn.calls.length > 0) {
    const declared = [...model.integrations.values()].filter((each) => each !== undefined)
    const said = (call: string) => integrationCall(declared, call)
    const unsafe = unsafeOf(model, fn.calls).map((call) => {
      const { title, operation } = said(call)
      return `${title} · ${operation}`
    })
    signs.push({
      shape: 'glyph',
      glyph: 'integration',
      tone: unsafe.length > 0 ? 'warning' : 'call',
      title: [
        `calls ${listed(
          fn.calls.map((call) => callWords(said(call))),
          3,
          ', ',
        )}`,
        ...(unsafe.length > 0 ? [`another attempt may repeat ${unsafe.join(', ')}`] : []),
      ].join('; '),
    })
  }
  if (callees.length > 0) signs.push(callsSign(model, callees))
  if (fn.bound === false) signs.push(DECLARED_ONLY)
  if (fn.routes && fn.routes.length > 0)
    signs.push({
      shape: 'text',
      text: 'HTTP',
      tone: 'call',
      title: fn.routes.map(routeWords).join('\n'),
    })
  if (fn.scoped) signs.push(MAY_CALL)
  if (fn.gaps.length > 0) signs.push(cantTellSign(fn.gaps))
  return signs
}

/** Where the reading cannot follow a row's code: a `?`, the reasons on hover. */
const cantTellSign = (gaps: readonly string[]): SceneSign => ({
  shape: 'text',
  text: '?',
  tone: 'warning',
  title: `can’t tell: ${gaps.join('; ')}`,
})

/** A callable its Domain's release asks to call. */
const MAY_CALL: SceneSign = { shape: 'text', text: 'may call', tone: 'call', title: 'Scope: call' }

/**
 * A callable its release asks to call that nothing read calls, no function, Provider or View:
 * what calls it is code the reading does not follow.
 */
const MAY_CALL_UNREAD: SceneSign = {
  ...MAY_CALL,
  title: 'Scope: call. Nothing read calls it: code Studio doesn’t follow may.',
}

/** Whether a read of `ref` leaves the Domain for another one: not its own Class, nor the Kernel's. */
function readsAbroad(ref: IrClassRef, domain: string): boolean {
  return ref.origin !== domain && !isKernelClass(ref)
}

/**
 * On an Integration whose Providers' calls are not all known: where the reading cannot tell, its
 * reasons on hover; a Provider read from behavior data written before Provider calls were, said
 * so. None where every call is read.
 */
function providerCallsBadge(integration: IntegrationLink | undefined): SceneBadge[] {
  const providers = integration?.providers ?? []
  const reasons = [
    ...new Set(providers.flatMap((provider) => (provider.gaps ?? []).map((gap) => gap.reason))),
  ]
  const unread = providers.some((provider) => provider.calls === undefined)
  if (reasons.length === 0 && !unread) return []
  return [
    {
      label: 'calls: can’t tell',
      tone: 'muted',
      title: [...reasons, ...(unread ? [PROVIDER_CALLS_UNREAD.hint!] : [])].join('\n'),
    },
  ]
}

/** The scopes a Domain's release asks on a Class, as a badge on its card. */
function scopeBadge(operations: readonly string[]): SceneBadge {
  return {
    label: `may ${operations.join(' · ')}`,
    tone: 'muted',
    title: `${operations.length === 1 ? 'Scope' : 'Scopes'}: ${operations.join(', ')}`,
  }
}

/**
 * What a change link reads under its verb: the states it moves between, and the relationship
 * it writes when the write is the Edge's own (links, unlinks). The Edges a Node is created or
 * deleted with, and a move whose states the reading cannot tell, are read in the Inspector:
 * a link reads one label.
 */
function changeMarks(model: BehaviorModel, change: Change): string[] {
  const own = change.verb !== 'create' && change.verb !== 'delete'
  return [
    ...change.moves,
    ...(own
      ? change.relationships.map((id) => relationshipName(model.classes.get(id)!, model.domain))
      : []),
  ]
}

/**
 * A change as a link from `from`, one per verb and end. A consequence — a link that goes with a
 * Node deleted — is a link of its own, dashed: the Kernel does it, not the mutation.
 */
function changeLink(
  from: string,
  { verb, nodes, consequence }: Pick<Change, 'verb' | 'nodes' | 'consequence'>,
  marks: readonly string[],
  opens: string,
  hubs: ReadonlySet<string>,
): SceneLink {
  return {
    id: `change:${from}:${consequence ? 'with-' : ''}${verb}:${nodes.join(',')}`,
    opens,
    kind: 'change',
    // the Kernel's word for a link that goes with a deleted Node
    label: consequence ? 'detaches' : VERB_WORDS[verb],
    from: { nodes: [from] },
    to: { nodes: [...nodes] },
    directed: true,
    tone: verb as VerbTone,
    ...(consequence ? { dashed: true } : {}),
    ...(marks.length > 0 ? { marks: [...marks] } : {}),
    ...(nodes.every((node) => hubs.has(node)) ? { ambient: true } : {}),
  }
}

/**
 * What an Integration's Provider needs of each Environment, as its card's badge: its keys, the
 * names read on hover; quiet and outlined where its Runtime declares none, or it is not known.
 */
function keysBadge(needs: EnvironmentNeeds | undefined): SceneBadge[] {
  const label = needs && needsLabel(needs)
  if (needs === undefined || label === undefined) return []
  return [
    {
      label,
      glyph: 'environment',
      tone: 'muted',
      title: needsTitle(needs),
      ...(needs.status === 'declared' ? {} : { outline: true, near: true }),
    },
  ]
}

/** What a hub's card says of it. */
const hubBadge = (reached: number, of: number, verb: string): SceneBadge => ({
  label: 'most functions',
  tone: 'muted',
  title: `${reached} of ${of} functions ${verb} it: its lines stay faint until one is lit`,
})

/** The Behavior Index's group beside the canvas's. */
const MUTATIONS_GROUP = 'index.mutations'

/** What a mutation no function's handler reaches says of itself. */
const UNUSED = 'no function uses it'

/**
 * What the Behavior Index lists: the functions by module and the Integrations they reach, as
 * the canvas draws them, and the mutations in a group listed shut — selected, one is drawn
 * between its functions and what it changes, as the `mutations` option draws it.
 * Classes are not listed: what a function changes is read from it.
 */
function behaviorIndex(
  model: BehaviorModel,
  nodes: readonly SceneNode[],
  groups: readonly SceneGroup[],
  /** why its Integrations are unknown: its deployment does not say them */
  unknown?: string,
): NonNullable<Scene['index']> {
  const entry = (node: SceneNode, group: string | undefined): SceneEntry => ({
    id: node.id,
    ...(node.anchor ? { anchor: node.anchor } : {}),
    label: node.label,
    ...(node.sublabel ? { sublabel: node.sublabel } : {}),
    ...(group ? { group } : {}),
    ...(node.tone ? { tone: node.tone } : {}),
    ...(node.icon ? { icon: node.icon } : {}),
    ...(node.nameMark ? { nameMark: node.nameMark } : {}),
    ...(node.hint ? { title: node.hint } : {}),
  })
  const used = new Set(model.functions.flatMap((fn) => fn.mutations))
  const mutations = [...model.mutations.values()].sort((left, right) =>
    left.label.localeCompare(right.label),
  )
  return {
    groups: [
      ...groups,
      // listed under the canvas's Providers, or alone where none is drawn but some are unknown
      ...(groups.some((group) => group.id === PROVIDERS_GROUP)
        ? []
        : [{ id: PROVIDERS_GROUP, label: PROVIDERS_LABEL }]),
      { id: MUTATIONS_GROUP, label: 'Mutations' },
    ],
    entries: [
      ...nodes
        .filter(
          (node) =>
            node.kind === 'function' ||
            node.kind === FOREIGN_KIND ||
            node.kind === TRIGGER_KIND ||
            node.kind === VIEW_KIND,
        )
        .map((node) => entry(node, node.group)),
      // an Integration by its Provider, its contract after; listed by Provider, the unknown last
      ...nodes
        .filter((node) => node.kind === 'integration')
        .map((node) => ({
          ...entry(node, PROVIDERS_GROUP),
          ...(node.subtitle ? { sublabel: node.subtitle } : {}),
        })),
      // unknown, never none, where an installed Domain's deployment does not say them
      ...(unknown === undefined
        ? []
        : [
            {
              id: `${PROVIDERS_GROUP}.unknown`,
              label: 'Unknown',
              title: unknown,
              group: PROVIDERS_GROUP,
              tone: 'muted' as const,
              icon: { glyph: 'integration' as const },
              quiet: true as const,
            },
          ]),
      ...mutations.map((mutation) => {
        const verbs = [...new Set(mutation.changes.map((change) => VERB_WORDS[change.verb]))]
        return {
          id: mutation.id,
          label: mutation.label,
          ...(used.has(mutation.id)
            ? verbs.length > 0
              ? { sublabel: verbs.join(' · ') }
              : {}
            : { sublabel: UNUSED }),
          group: MUTATIONS_GROUP,
          tone: 'fn' as const,
          icon: { glyph: 'mutation' as const },
        }
      }),
    ],
    shut: [MUTATIONS_GROUP],
  }
}

export function projectBehavior(
  bundle: StudioSchemaBundle,
  options: LensOptions,
  focus?: string,
): Scene {
  if (!bundle.ir) {
    return {
      key: `behavior:${bundle.domainId}:empty`,
      nodes: [],
      links: [],
      groups: [],
      folded: [],
    }
  }
  const model = behaviorModel(bundle)
  const { domain, functions, mutations } = model
  const showAll = options.mutations === true
  const showReads = options.reads === true
  const showCalls = options.calls === true
  const hues = moduleHues(bundle)

  // The mutations drawn, by the function that uses each: every one, or around the focus.
  const through = (fn: FunctionModel, mutation: string) =>
    showAll || focus === fn.id || focus === mutation

  // A hub is what most functions reach, at rest, through anything.
  const reach = new Map<string, Set<string>>()
  const reached = (target: string, fn: string) =>
    reach.set(target, (reach.get(target) ?? new Set()).add(fn))
  // Without handler sources, what a function reaches is what its declaration names.
  for (const fn of functions) {
    for (const node of model.handlers ? changedBy(model, fn) : namedBy(fn)) reached(node, fn.id)
    for (const call of fn.calls) reached(integrationTarget(operationOf(call).key), fn.id)
  }
  const hubs = new Set(
    [...reach]
      .filter(([, by]) => by.size >= HUB_LEAST && by.size >= functions.length * HUB_SHARE)
      .map(([target]) => target),
  )

  const links: SceneLink[] = []
  const drawnMutations = new Set<string>()
  const targets = new Set<string>()
  const integrationsDrawn = new Set<string>()
  const functionIds = new Set(functions.map((fn) => fn.id))
  /** whether a callee is drawn: a function of this Domain, or one of another a call reaches */
  const drawable = (callee: string) => functionIds.has(callee) || model.foreign.has(callee)
  // A call between two functions is a mark on the caller's row, drawn while lit. A call into
  // another Domain leaves this one: it is drawn at rest, as a call to an Integration is. A View's
  // call comes from the External band: drawn at rest, faint where the Views call many.
  const callLink = (
    from: string,
    callee: string,
    rest: 'drawn' | 'faint' | 'lit',
    tone: SceneTone = 'call',
  ): SceneLink => ({
    id: `calls:${from}:${callee}`,
    opens: callee,
    kind: 'call',
    label: 'calls',
    from: { nodes: [from] },
    to: { nodes: [callee] },
    directed: true,
    tone,
    ...(showCalls || model.foreign.has(callee) || rest === 'drawn'
      ? {}
      : rest === 'faint'
        ? { ambient: true }
        : { latent: true }),
  })

  for (const fn of functions) {
    // What its folded mutations change, one link per verb and end.
    const folded = new Map<
      string,
      {
        verb: ChangeVerb
        consequence: boolean
        nodes: string[]
        marks: Set<string>
        by: Set<string>
      }
    >()
    for (const id of fn.mutations) {
      const mutation = mutations.get(id)!
      if (through(fn, id)) {
        drawnMutations.add(id)
        links.push({
          id: `uses:${fn.id}:${id}`,
          opens: id,
          kind: 'uses',
          label: '',
          from: { nodes: [fn.id] },
          to: { nodes: [id] },
          directed: true,
          tone: 'fn',
        })
        continue
      }
      for (const change of [...mutation.changes, ...mutation.consequences]) {
        const key = `${change.consequence ? '~' : ''}${change.verb}|${change.nodes.join(',')}`
        const entry = folded.get(key) ?? {
          verb: change.verb,
          consequence: change.consequence === true,
          nodes: change.nodes,
          marks: new Set<string>(),
          by: new Set<string>(),
        }
        for (const mark of changeMarks(model, change)) entry.marks.add(mark)
        entry.by.add(id)
        folded.set(key, entry)
      }
    }
    for (const { verb, consequence, nodes, marks, by } of folded.values()) {
      for (const node of nodes) targets.add(node)
      links.push(
        changeLink(
          fn.id,
          { verb, nodes, ...(consequence ? { consequence: true } : {}) },
          [...marks],
          by.size === 1 ? [...by][0]! : fn.id,
          hubs,
        ),
      )
    }

    // One link per Integration, naming the operations called on it.
    const called = new Map<string, string[]>()
    for (const call of fn.calls) {
      const { key, name } = operationOf(call)
      called.set(key, [...(called.get(key) ?? []), name])
    }
    for (const [key, names] of called) {
      const target = integrationTarget(key)
      integrationsDrawn.add(key)
      const unsafe = unsafeOf(
        model,
        names.map((name) => `${key}.${name}`),
      ).map((call) => operationOf(call).name)
      links.push({
        id: `call:${fn.id}:${key}`,
        opens: target,
        kind: 'call',
        label: listed(names),
        from: { nodes: [fn.id] },
        to: { nodes: [target] },
        directed: true,
        tone: unsafe.length > 0 ? 'warning' : 'call',
        ...(unsafe.length > 0
          ? { marks: [`another attempt may repeat ${unsafe.join(', ')}`] }
          : {}),
        ...(hubs.has(target) ? { ambient: true } : {}),
      })
    }

    for (const callee of fn.callees.filter(drawable)) links.push(callLink(fn.id, callee, 'lit'))

    // A bundle with no handler sources says what each declaration names, and nothing else.
    if (!model.handlers) {
      for (const node of namedBy(fn)) {
        targets.add(node)
        links.push({
          id: `names:${fn.id}:${node}`,
          opens: fn.id,
          kind: 'names',
          label: signatureWords(fn, node),
          from: { nodes: [fn.id] },
          to: { nodes: [node] },
          directed: true,
          tone: 'muted',
          ...(hubs.has(node) ? { ambient: true } : {}),
        })
      }
    }

    // A read of another Domain's Class leaves this one: it is drawn at rest, as a call there is.
    // The Kernel's Classes are every Domain's: a read of them waits for the option.
    for (const node of fn.reads) {
      if (showReads || readsAbroad(model.classes.get(node)!, domain)) {
        targets.add(node)
        links.push({
          id: `read:${fn.id}:${node}`,
          opens: fn.id,
          kind: 'read',
          label: 'reads',
          from: { nodes: [fn.id] },
          to: { nodes: [node] },
          directed: true,
          tone: 'muted',
          dashed: true,
        })
      }
    }
  }

  // An Integration whose Providers call another Domain is drawn, whatever reaches it: the call
  // leaves the Domain. What its Providers call is drawn as a function's calls are.
  for (const [key, callees] of model.providerCalls)
    if (callees.some((callee) => model.foreign.has(callee))) integrationsDrawn.add(key)
  for (const key of integrationsDrawn)
    for (const callee of (model.providerCalls.get(key) ?? []).filter(drawable))
      links.push(callLink(integrationTarget(key), callee, 'lit'))

  // Each View that calls a function, or whose calls cannot all be told, is a row of the Views box
  // in the External band, each of its calls drawn at rest: faint until lit where the Views call
  // more of the Domain's functions than read at a glance. What it runs itself, its Queries and
  // Mutations, the Views page shows.
  const views = model.views.filter((view) => view.callees.some(drawable) || view.gaps.length > 0)
  const viewCalls = views.reduce(
    (total, view) => total + view.callees.filter((callee) => functionIds.has(callee)).length,
    0,
  )
  const viewRest = viewCalls > VIEW_CALLS_AT_REST ? 'faint' : 'drawn'
  for (const view of views)
    for (const callee of view.callees.filter(drawable))
      links.push(callLink(view.id, callee, viewRest, VIEWS.tone))

  // A Class the release asks scopes on is drawn, whatever reaches it.
  for (const id of model.scopes.keys()) targets.add(id)

  // One no function uses is drawn with the others, or when it is the focus: nothing leads to it.
  for (const id of model.unused) if (showAll || focus === id) drawnMutations.add(id)
  const unused = new Set(model.unused)

  // Each drawn mutation links to what it changes, once, whoever uses it.
  const drawn = [...drawnMutations].sort()
  for (const id of drawn) {
    const mutation = mutations.get(id)!
    for (const change of [...mutation.changes, ...mutation.consequences]) {
      for (const node of change.nodes) targets.add(node)
      links.push(changeLink(id, change, changeMarks(model, change), id, hubs))
    }
  }

  // ── nodes: functions, then mutations, then what they change, then what they reach ──
  const nodes: SceneNode[] = functions.map((fn) => {
    const rows: SceneRow[] = fn.mutations.map((id) => {
      const mutation = mutations.get(id)!
      const verbs = [...new Set(mutation.changes.map((change) => VERB_WORDS[change.verb]))]
      const signs = preconditionSigns(mutation)
      return {
        id,
        label: mutation.label,
        ...(verbs.length > 0 ? { detail: verbs.join(' · ') } : {}),
        ...(signs.length > 0 ? { signs } : {}),
      }
    })
    return {
      id: fn.id,
      ...(fn.owner ? { anchor: `class.${fn.owner}.method.${fn.label}` } : {}),
      kind: 'function',
      shape: 'card',
      column: COLUMN.functions,
      label: fn.label,
      ...(fn.owner ? { sublabel: fn.owner } : {}),
      group: `module.${fn.module}`,
      ...kindMarks(fn),
      tone: 'fn',
      counts: fn.mutations.length > 0 ? [{ label: 'mutations', value: fn.mutations.length }] : [],
      badges: functionBadges(fn),
      signs: functionSigns(
        model,
        fn,
        fn.callees.filter((callee) => functionIds.has(callee) || model.foreign.has(callee)),
      ),
      rows,
    }
  })

  // Each trigger is a row of the Triggers box, in the External band, its line drawn at rest.
  const triggered = functions.flatMap((fn) => fn.triggers.map((trigger) => ({ fn, trigger })))
  for (const { fn, trigger } of triggered) {
    const id = triggerTargetOf(fn.key, trigger.name)
    nodes.push({
      id,
      kind: TRIGGER_KIND,
      shape: 'card',
      column: COLUMN.external,
      label: triggerWords(trigger).sentence,
      sublabel: `→ ${fn.key}`,
      group: TRIGGERS.group.id,
      icon: { glyph: TRIGGER_GLYPH[trigger.kind], title: TRIGGER_KIND_WORDS[trigger.kind] },
      hint: triggerHint(trigger),
      tone: 'trigger',
      counts: [],
    })
    links.push({
      id: `starts:${id}`,
      opens: id,
      kind: 'starts',
      label: '',
      from: { nodes: [id] },
      to: { nodes: [fn.id] },
      directed: true,
      tone: TRIGGERS.tone,
    })
  }

  for (const id of drawn) {
    const mutation = mutations.get(id)!
    nodes.push({
      id,
      kind: 'mutation',
      shape: 'pill',
      column: COLUMN.mutations,
      label: mutation.label,
      ...(unused.has(id)
        ? { sublabel: UNUSED }
        : mutation.gaps.length > 0
          ? { sublabel: 'can’t tell' }
          : {}),
      icon: { glyph: 'mutation' },
      tone: unused.has(id) ? 'muted' : 'fn',
      signs: preconditionSigns(mutation),
    })
  }

  // What each verb does to each Class, by the functions doing it.
  const doneTo = new Map<string, Map<ChangeVerb, Set<string>>>()
  for (const fn of functions)
    for (const [verb, changed] of verbsOf(model, fn))
      for (const node of changed) {
        const verbs = doneTo.get(node) ?? doneTo.set(node, new Map()).get(node)!
        verbs.set(verb, (verbs.get(verb) ?? new Set()).add(fn.id))
      }
  const modules = [...new Set(functions.map((fn) => fn.module))].sort((left, right) =>
    left.localeCompare(right),
  )
  const readers = new Map<string, number>()
  for (const fn of functions)
    for (const node of fn.reads) readers.set(node, (readers.get(node) ?? 0) + 1)
  const classNodes = [...targets]
    .map((id) => ({ id, ref: model.classes.get(id)! }))
    .sort(
      (left, right) =>
        Number(left.ref.origin !== domain) - Number(right.ref.origin !== domain) ||
        Number(isKernelClass(left.ref)) - Number(isKernelClass(right.ref)) ||
        left.ref.origin.localeCompare(right.ref.origin) ||
        left.id.localeCompare(right.id),
    )
  for (const { id, ref } of classNodes) {
    const member = resolveClass(bundle, ref)
    const home = ref.origin === domain
    const changed = reach.get(id)?.size ?? 0
    const verbs = doneTo.get(id)
    const tallies: SceneTally[] = VERB_ORDER.flatMap((verb) => {
      const by = verbs?.get(verb)?.size ?? 0
      return by > 0 ? [{ label: `${VERB_PASSIVE[verb]} by ${by}`, value: by, tone: verb }] : []
    })
    // where its reads are drawn, the card counts its readers
    const read = showReads || readsAbroad(ref, domain) ? (readers.get(id) ?? 0) : 0
    if (read > 0) tallies.push({ label: `read by ${read}`, value: read, tone: 'read' })
    // A Class stands beside the module that declares it, when that module has functions.
    const declared = home ? moduleOfMember(bundle, 'class', ref.name) : undefined
    nodes.push({
      id,
      kind: home ? 'class' : isKernelClass(ref) ? 'kernel class' : 'imported class',
      shape: 'card',
      column: COLUMN.changed,
      label: ref.name,
      // another Domain's stands in its frame, which names the Domain
      ...(home ? {} : { group: foreignClasses(ref.origin) }),
      ...classIcon(bundle, ref, member),
      tone: home ? 'node' : 'muted',
      counts: changed > 0 ? [{ label: 'functions', value: changed }] : [],
      ...(tallies.length > 0 ? { tallies } : {}),
      ...(hubs.has(id) || model.scopes.has(id)
        ? {
            badges: [
              ...(hubs.has(id)
                ? [hubBadge(changed, functions.length, model.handlers ? 'change' : 'name')]
                : []),
              ...(model.scopes.has(id) ? [scopeBadge(model.scopes.get(id)!)] : []),
            ],
          }
        : {}),
      ...(declared && modules.includes(declared) ? { beside: `module.${declared}` } : {}),
    })
  }

  // Each Integration reached is a card led by its Provider, its contract under it, its operations
  // its rows: each with the mark of what another attempt may do, at most. They stand together in
  // the Providers' frame, listed by Provider, those one Provider backs together; then those the
  // runtime picks a Provider for among several, then those whose Provider is not known: the Index
  // keeps that order, the canvas's layout places the frame beside the functions that call them.
  const reachedWords = [...integrationsDrawn]
    .map((key) => ({ key, words: integrationWords(key, model.integrations.get(key)) }))
    .sort(
      (left, right) =>
        providerRank(left.words.provider) - providerRank(right.words.provider) ||
        left.words.title.localeCompare(right.words.title) ||
        left.words.contract.localeCompare(right.words.contract) ||
        left.key.localeCompare(right.key),
    )
  for (const { key, words } of reachedWords) {
    const target = integrationTarget(key)
    const integration = model.integrations.get(key)
    const called = [
      ...new Set(
        functions.flatMap((fn) =>
          fn.calls
            .filter((call) => operationOf(call).key === key)
            .map((call) => operationOf(call).name),
        ),
      ),
    ].sort()
    const operations =
      integration?.operations ?? called.map((name) => ({ name, replay: [] as const }))
    const uncalled = operations.filter((operation) => !called.includes(operation.name)).length
    const by = reach.get(target)?.size ?? 0
    const calls = (model.providerCalls.get(key) ?? []).filter(drawable)
    nodes.push({
      id: target,
      kind: 'integration',
      shape: 'card',
      column: COLUMN.external,
      group: PROVIDERS_GROUP,
      label: words.title,
      subtitle: words.subtitle,
      icon: { providers: providerMarks(words.provider.providers) },
      // on hover over its Index row: what declares its Providers, or why none is known
      hint: words.provider.title,
      tone: 'muted',
      tallies: [
        // drawn where its Providers call another Domain, though no function calls it
        ...(by > 0 ? [{ label: `called by ${by}`, value: by, tone: 'call' as const }] : []),
        // what its Providers' code calls: a card draws no sign, so it is counted beside its callers
        ...(calls.length > 0
          ? [{ label: `calls ${calls.length}`, value: calls.length, tone: 'call' as const }]
          : []),
        // said only where some go uncalled: its rows list them all
        ...(uncalled > 0
          ? [
              {
                label: `${operations.length - uncalled} of ${operations.length} operations called`,
                value: operations.length - uncalled,
                tone: 'call' as const,
              },
            ]
          : []),
      ],
      badges: [
        ...keysBadge(needsOf(bundle.overlay.environment, key)),
        ...providerCallsBadge(integration),
        ...(integration?.operations
          ? []
          : [
              {
                label: 'can’t tell',
                tone: 'warning' as const,
                title: 'Its declaration could not be read',
              },
            ]),
        ...(hubs.has(target) ? [hubBadge(by, functions.length, 'reach')] : []),
      ],
      rows: operations.map((operation) => {
        const mark = RETRY_MARKS[retrySafetyOf(operation.replay)]
        const title = retryTitle(operation.replay)
        return {
          id: `${target}.operation.${operation.name}`,
          label: operation.name,
          hint: called.includes(operation.name) ? title : `${title} No function calls it.`,
          ...(mark
            ? {
                signs: [
                  mark.glyph
                    ? { shape: 'glyph' as const, glyph: mark.glyph, tone: mark.tone, title }
                    : { shape: 'text' as const, text: mark.text, tone: mark.tone, title },
                ],
              }
            : {}),
        }
      }),
      rowsAlways: true,
    })
  }

  // Each other Domain called is one box in the External band, the Methods called its rows.
  const abroad = [...model.foreign.values()].sort(
    (left, right) =>
      left.owner.origin.localeCompare(right.owner.origin) || left.id.localeCompare(right.id),
  )
  const callers = new Map<string, Callers>()
  const count = (kind: keyof Callers) => (callee: string) => {
    const by = callers.get(callee) ?? { functions: 0, providers: 0, views: 0 }
    callers.set(callee, { ...by, [kind]: by[kind] + 1 })
  }
  for (const fn of functions) fn.callees.forEach(count('functions'))
  for (const key of integrationsDrawn) model.providerCalls.get(key)?.forEach(count('providers'))
  for (const view of views) view.callees.forEach(count('views'))
  const callersOf = (id: string) => {
    const by = callers.get(id)
    return by ? by.functions + by.providers + by.views : 0
  }
  for (const called of abroad) {
    const by = callersOf(called.id)
    nodes.push({
      id: called.id,
      kind: FOREIGN_KIND,
      shape: 'card',
      column: COLUMN.external,
      label: called.method,
      sublabel: called.owner.name,
      group: foreignGroup(called.owner.origin),
      ...kindMarks(called),
      tone: 'muted',
      counts: [],
      signs: [
        ...(by > 0
          ? [
              {
                shape: 'text' as const,
                text: `called by ${by}`,
                tone: 'call' as const,
                title: `${callersWords(callers.get(called.id)!)} of this Domain ${by === 1 ? 'calls' : 'call'} it`,
              },
            ]
          : []),
        ...(called.scoped ? [by > 0 ? MAY_CALL : MAY_CALL_UNREAD] : []),
      ],
    })
  }

  for (const view of views) {
    const callees = view.callees.filter(drawable)
    nodes.push({
      id: view.id,
      kind: VIEW_KIND,
      shape: 'card',
      column: COLUMN.external,
      label: nameWords(view.slug),
      group: VIEWS.group.id,
      icon: { glyph: 'view' },
      tone: 'muted',
      counts: [],
      signs: [
        ...(callees.length > 0 ? [callsSign(model, callees)] : []),
        ...(view.gaps.length > 0 ? [cantTellSign(view.gaps)] : []),
      ],
    })
  }

  // Every module is one box, its functions its rows; the box says how many. Each external kind
  // wears its own hue and mark: the triggers, the Views, the Providers' frame; another Domain, its
  // own icon. The layout stands each beside the functions it reaches.
  const groups: SceneGroup[] = [
    ...(triggered.length > 0
      ? [{ ...TRIGGERS.group, caption: counted(triggered.length, 'schedule') }]
      : []),
  ]
  groups.push(
    ...modules.map((module): SceneGroup => {
      const count = functions.filter((fn) => fn.module === module).length
      return {
        id: `module.${module}`,
        label: moduleLabel(module, bundle.schemaDir),
        ...(hues.has(module) ? { hue: hues.get(module)! } : {}),
        members: 'rows',
        caption: counted(count, 'function'),
      }
    }),
  )

  for (const origin of new Set(abroad.map((called) => called.owner.origin))) {
    const rows = abroad.filter((called) => called.owner.origin === origin)
    const allCalled = rows.every((called) => callersOf(called.id) > 0)
    const svg = domainIconOf(bundle, origin)
    groups.push({
      id: foreignGroup(origin),
      label: domainName(origin),
      domain: { origin, ...(svg ? { svg } : {}) },
      members: 'rows',
      // a module of this Domain may bear the same name: the box says it is a Domain
      caption: `Domain · ${counted(rows.length, 'function')}${allCalled ? ' called' : ''}`,
    })
  }

  if (views.length > 0) groups.push({ ...VIEWS.group, caption: counted(views.length, 'View') })

  if (reachedWords.length > 0)
    groups.push({
      id: PROVIDERS_GROUP,
      label: PROVIDERS_LABEL,
      hue: PROVIDER_HUE,
      glyph: 'integration',
      framed: true,
    })

  // Each other Domain whose Classes the graph holds frames them, led by its icon: the Kernel too.
  const elsewhere = [...new Set(classNodes.map(({ ref }) => ref.origin))].filter(
    (origin) => origin !== domain,
  )
  for (const origin of elsewhere) {
    const svg = domainIconOf(bundle, origin)
    groups.push({
      id: foreignClasses(origin),
      label: domainName(origin),
      domain: { origin, ...(svg ? { svg } : {}) },
      framed: true,
      // a module of this Domain may bear the same name: the frame says it is a Domain
      ...(origin === KERNEL_ORIGIN ? {} : { caption: 'Domain' }),
    })
  }

  const folded: SceneFold[] = []
  const unreached = [...model.integrations.keys()].filter((key) => !integrationsDrawn.has(key))
  if (unreached.length > 0) {
    folded.push({
      label: 'Unreached Integrations',
      count: unreached.length,
      reason: 'No function reaches them.',
    })
  }

  return {
    key: [
      'behavior',
      bundle.domainId,
      bundle.renderFingerprint,
      showAll ? 'mutations' : (focus ?? ''),
      showReads ? 'reads' : '',
      showCalls ? 'calls' : '',
    ].join(':'),
    nodes,
    links,
    groups,
    folded,
    trunkLabel: 'labels',
    lines: 'ribbons',
    bands: BANDS,
    index: behaviorIndex(
      model,
      nodes,
      groups,
      noBehaviorOf(bundle) === 'instance' ? NO_BEHAVIOR_DATA_HINT : undefined,
    ),
    ...(nodes.length === 0
      ? { empty: 'The Schema declares no function: nothing here runs or changes the graph.' }
      : {}),
  }
}
