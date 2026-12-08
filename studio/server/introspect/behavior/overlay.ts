/**
 * The behavior data on Studio's overlay: each callable's handler link, each Query and Mutation with
 * its effects, preconditions and input, and each Integration. The behavior data names Schema Keys,
 * SDK verbs, codes and locations; Studio keys its own Classes and callables by name, says each gap
 * in its words (`./words`) and, where it has the sources, quotes them (`./quotes`).
 *
 * The format's codes are open: a later minor version may add one. Studio ignores what it does not
 * know, as the format asks: an entry, a part or a use with an unknown code is left out, a field of
 * an unknown kind reads as `unknown`.
 */
import type {
  Behavior,
  BehaviorCallSite,
  CallableBehavior,
  DefinitionBehavior,
  Effect,
  InputField,
  InputUse,
  IntegrationBehavior,
  IntegrationProvider,
  Precondition,
  Span,
  ViewBehavior,
} from '../../../../src/lib/behavior'
import type {
  CallAuthority,
  CallSite,
  CodeSpan,
  DeclaredErrorLink,
  DefinitionEffect,
  DefinitionEffectKind,
  DefinitionInput,
  DefinitionInputField,
  DefinitionInputKind,
  DefinitionInputUse,
  DefinitionLink,
  DefinitionPrecondition,
  DefinitionPreconditionKind,
  HandlerLink,
  IntegrationLink,
  IntegrationProviderLink,
  IntegrationReplay,
  PreconditionCondition,
  PreconditionTermName,
  SchemaIR,
  SchemaOverlay,
  ViewBehaviorLink,
} from '../../../shared/contracts/schema'
import type { Quotes } from './quotes'

import { callableKeyOf } from '../../source/release'
import { gapWords, sourceGaps } from './words'

/** What a Domain's behavior adds to its overlay; its source spans are read apart. */
type BehaviorOverlay = Pick<
  SchemaOverlay,
  'handlerLinks' | 'definitions' | 'integrations' | 'views'
>

export const NO_BEHAVIOR: BehaviorOverlay = { handlerLinks: [], definitions: [], integrations: [] }

/** The codes Studio knows, by what they name. */
const CALLABLE_KINDS: readonly HandlerLink['kind'][] = ['action', 'workflow']
const EFFECT_KINDS: readonly DefinitionEffectKind[] = [
  'create',
  'update',
  'delete',
  'transition',
  'expect',
  'read',
]
const ROLES: readonly NonNullable<DefinitionEffect['role']>[] = ['root', 'traverse']
const PRECONDITION_KINDS: readonly DefinitionPreconditionKind[] = [
  'node',
  'edge',
  'none',
  'exists',
  'count',
  'unchanged',
  'query',
]
const TERMS: readonly PreconditionTermName[] = [
  'node',
  'source',
  'target',
  'slug',
  'equals',
  'absent',
  'props',
  'range',
  'bounds',
  'ids',
  'query',
]
const CONDITIONS: readonly PreconditionCondition['kind'][] = ['when', 'unless', 'each', 'caught']
const FORMS: readonly DefinitionInput['form'][] = ['fields', 'value', 'none', 'unread']
const INPUT_KINDS: readonly DefinitionInputKind[] = ['node', 'nodes', 'value', 'values', 'unknown']
const USE_KINDS: readonly DefinitionInputUse['kind'][] = ['node', 'property']
const REPLAYS: readonly IntegrationReplay[] = ['safe', 'keyed', 'unsafe']
const SITE_KINDS: readonly CallSite['kind'][] = [
  'query',
  'mutation',
  'integration',
  'kernel',
  'error',
  'call',
]
const AUTHORITIES: readonly CallAuthority[] = ['executor', 'caller', 'unknown']

/** Whether `code` is one of `codes`, the ones Studio knows. */
function known<Code extends string>(
  codes: readonly Code[],
  code: string | undefined,
): code is Code {
  return (codes as readonly string[]).includes(code as string)
}

/**
 * Whether behavior data of `version` reads what Providers and Views call: 1.5.0 and every later
 * 1.x. Data the installed SDK writes, of no stated version, does.
 */
function readsCalls(version: string | undefined): boolean {
  if (version === undefined) return true
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return major > 1 || (major === 1 && minor >= 5)
}

/**
 * The behavior data on the overlay of the Domain `origin`, whose Schema is `ir`. With `quotes`,
 * each name, doc, type, part and condition reads as the source writes it; without, as the behavior
 * data says it.
 */
export function behaviorOverlay(
  behaviorData: Behavior,
  {
    origin,
    ir,
    quotes,
    active,
    version,
  }: {
    origin: string
    ir: SchemaIR | null
    quotes?: Quotes
    /** the Provider id a deployed runtime binds, by Integration key; never in Build */
    active?: Readonly<Record<string, string>>
    /** the version of the behavior data a deployment serves; absent for the one Build reads */
    version?: string
  },
): BehaviorOverlay {
  const classOf = (key: string) => {
    const match = /^(.+?):class\.(.+)$/.exec(key)
    return match && match[1] === origin ? match[2]! : key
  }
  // behavior data that places calls (1.2.0) places each one a handler makes; older data, or data
  // bounded without placing, places none: a handler's calls are then not said to be placed, not
  // said none
  const placing =
    !(behaviorData.omitted ?? []).includes('sites') &&
    Object.values(behaviorData.callables).some((callable) => callable.sites !== undefined)
  const reading: IntegrationReading = {
    quotes,
    // gaps the data leaves out may hold one: what it lists none for is then not known either
    unbounded:
      (behaviorData.omitted ?? []).includes('gaps') ||
      (behaviorData.gaps ?? []).some((gap) => gap.reason === 'provider-unresolved'),
    active,
    origin,
    readsCalls: readsCalls(version),
  }
  const views = behaviorData.views && viewLinks(origin, behaviorData.views)
  return {
    handlerLinks: Object.entries(behaviorData.callables)
      .flatMap(([key, callable]) => {
        const link = handlerLink(origin, ir, key, callable, placing)
        return link ? [link] : []
      })
      .sort((left, right) =>
        left.owner === right.owner
          ? left.method.localeCompare(right.method)
          : left.owner.localeCompare(right.owner),
      ),
    definitions: [
      ...Object.entries(behaviorData.queries).map(([id, definition]) =>
        definitionLink('query', id, definition, { behaviorData, classOf, quotes }),
      ),
      ...Object.entries(behaviorData.mutations).map(([id, definition]) =>
        definitionLink('mutation', id, definition, { behaviorData, classOf, quotes }),
      ),
    ].sort((left, right) => left.id.localeCompare(right.id)),
    integrations: Object.entries(behaviorData.integrations)
      .map(([key, integration]) => integrationLink(key, integration, reading))
      .sort((left, right) => left.key.localeCompare(right.key)),
    ...(views ? { views } : {}),
  }
}

/** A callable Key's owner on Studio's terms: the Domain's Function, or a Method of its Class. */
function ownerOf(
  origin: string,
  ir: SchemaIR | null,
  key: string,
): Pick<HandlerLink, 'owner' | 'ownerKind' | 'method' | 'static'> | undefined {
  const prefix = `${origin}:`
  if (!key.startsWith(prefix)) return undefined
  const local = key.slice(prefix.length)
  if (local.startsWith('function.'))
    return { owner: origin, ownerKind: 'function', method: local.slice(9), static: true }
  const method = /^class\.([^.]+)\.method\.(.+)$/.exec(local)
  if (!method) return undefined
  const [, owner, name] = method as unknown as [string, string, string]
  return {
    owner,
    ownerKind: 'class',
    method: name,
    static: ir?.classes[owner]?.methods[name]?.static ?? false,
  }
}

function handlerLink(
  origin: string,
  ir: SchemaIR | null,
  key: string,
  callable: CallableBehavior,
  placing: boolean,
): HandlerLink | undefined {
  const owner = ownerOf(origin, ir, key)
  const kind = callable.kind
  if (!owner || !known(CALLABLE_KINDS, kind)) return undefined
  const definitions = [...new Set([...(callable.queries ?? []), ...(callable.mutations ?? [])])]
  const calls = (callable.calls ?? []).map((called) => callableKeyOf(origin, called))
  const integrationGaps = sourceGaps(
    callable.gaps?.filter((gap) => gap.subject === 'integrations' || gap.subject === 'context'),
  )
  return {
    ...owner,
    kind,
    wiringFile: callable.declaration.file,
    wiringLine: callable.declaration.line,
    ...(callable.handler
      ? { handlerFile: callable.handler.file, handlerLine: callable.handler.line }
      : { unlinked: true }),
    implemented: callable.implemented,
    ...(callable.kernel?.length ? { kernelCalls: [...callable.kernel] } : {}),
    ...(definitions.length > 0 ? { definitions: definitions.sort() } : {}),
    ...(calls.length > 0 ? { calls: calls.sort() } : {}),
    ...(callable.integrations?.length ? { integrations: [...callable.integrations] } : {}),
    ...(integrationGaps.length > 0 ? { integrationGaps } : {}),
    ...placedOf(callable, placing, origin),
  }
}

/**
 * A callable's sites, every one when the behavior data is `placing` them (none placed is then
 * none), and its declared errors; a site of a kind Studio does not know is left out.
 */
function placedOf(
  callable: CallableBehavior,
  placing: boolean,
  origin: string,
): Pick<HandlerLink, 'sites' | 'errors'> {
  const sites = callSites(callable.sites, origin)
  const errors = Object.entries(callable.errors ?? {}).map(
    ([code, { message, declaration }]): [string, DeclaredErrorLink] => [
      code,
      {
        ...(message !== undefined ? { message } : {}),
        ...(declaration ? { file: declaration.file, line: declaration.line } : {}),
      },
    ],
  )
  return {
    ...(placing ? { sites } : {}),
    ...(errors.length > 0 ? { errors: Object.fromEntries(errors) } : {}),
  }
}

/**
 * Call sites on Studio's terms, a callable's (`call`) keyed by `origin` as `HandlerLink.calls`
 * keys it; a site of a kind Studio does not know is left out.
 */
function callSites(sites: readonly BehaviorCallSite[] | undefined, origin: string): CallSite[] {
  return (sites ?? []).flatMap((site): CallSite[] => {
    const { kind, name, as, authority } = site
    if (!known(SITE_KINDS, kind)) return []
    return [
      {
        ...spanOf(site),
        kind,
        name: kind === 'call' ? callableKeyOf(origin, name) : name,
        // an authority Studio does not know is one it cannot say
        ...(as !== undefined ? { as: known(AUTHORITIES, as) ? as : 'unknown' } : {}),
        ...(authority ? { authority: spanOf(authority) } : {}),
      },
    ]
  })
}

/** A span on Studio's terms, without what the behavior data carries beside it. */
function spanOf({ file, line, column, endLine, endColumn }: Span): CodeSpan {
  return { file, line, column, endLine, endColumn }
}

/** What maps a definition: the behavior data it is part of, Studio's Class names and the quotes. */
interface Reading {
  behaviorData: Behavior
  classOf: (key: string) => string
  quotes: Quotes | undefined
}

function definitionLink(
  kind: DefinitionLink['kind'],
  id: string,
  definition: DefinitionBehavior,
  reading: Reading,
): DefinitionLink {
  const { classOf, quotes } = reading
  const declared = quotes?.declaration(definition) ?? {}
  const effects = (definition.effects ?? []).flatMap((effect) => {
    const mapped = definitionEffect(effect, classOf)
    return mapped ? [mapped] : []
  })
  const preconditions = (definition.preconditions ?? []).flatMap((precondition) => {
    const mapped = definitionPrecondition(precondition, classOf, quotes)
    return mapped ? [mapped] : []
  })
  const input = definition.input && definitionInput(definition.input, reading)
  const gaps = sourceGaps(definition.gaps)
  return {
    kind,
    id,
    ...(declared.name ? { name: declared.name } : {}),
    file: definition.file,
    line: definition.line,
    classes: [...new Set(effects.map((effect) => effect.class))],
    ...(declared.doc ? { doc: declared.doc } : {}),
    ...(effects.length > 0 ? { effects } : {}),
    ...(preconditions.length > 0 ? { preconditions } : {}),
    ...(gaps.length > 0 ? { gaps } : {}),
    ...(input ? { input } : {}),
  }
}

function definitionEffect(
  effect: Effect,
  classOf: (key: string) => string,
): DefinitionEffect | undefined {
  const kind = effect.kind
  if (!known(EFFECT_KINDS, kind)) return undefined
  const role = effect.role
  return {
    kind,
    class: classOf(effect.class),
    verb: effect.verb,
    file: effect.file,
    line: effect.line,
    ...(effect.property !== undefined ? { property: effect.property } : {}),
    ...(effect.from !== undefined ? { from: effect.from } : {}),
    ...(effect.event !== undefined ? { event: effect.event } : {}),
    ...(effect.to !== undefined ? { to: effect.to } : {}),
    ...(known(ROLES, role) ? { role } : {}),
  }
}

function definitionPrecondition(
  precondition: Precondition,
  classOf: (key: string) => string,
  quotes: Quotes | undefined,
): DefinitionPrecondition | undefined {
  const kind = precondition.kind
  if (!known(PRECONDITION_KINDS, kind)) return undefined
  const terms = precondition.terms.filter((term) => known(TERMS, term))
  const under = (precondition.under ?? []).flatMap((condition) => {
    const conditionKind = condition.kind
    return known(CONDITIONS, conditionKind) ? [{ kind: conditionKind, line: condition.line }] : []
  })
  const written = quotes?.precondition(precondition, kind, terms, under)
  const gap = precondition.gaps
    ?.map((each) =>
      each.reason === 'name-unknown' && written?.failure
        ? `${gapWords(each)}: ${written.failure}`
        : gapWords(each),
    )
    .join('; ')
  return {
    kind,
    classes: precondition.classes.map(classOf),
    ...(precondition.name !== undefined ? { name: precondition.name } : {}),
    terms: terms.map((term, index) => {
      const text = written?.terms[index]
      return { term, ...(text !== undefined ? { text } : {}) }
    }),
    file: precondition.file,
    line: precondition.line,
    ...(under.length > 0
      ? {
          under: under.map((condition, index) => {
            const source = written?.under[index]
            return {
              kind: condition.kind,
              ...(source !== undefined ? { source } : {}),
              line: condition.line,
            }
          }),
        }
      : {}),
    ...(gap ? { gap } : {}),
  }
}

/**
 * A definition's input on Studio's terms: the fields of the shape it names, each with whether
 * `build` reads it and what it compares it with. A field `build` does not list is unread, unless
 * the input escapes the reading: then the reading cannot tell.
 */
function definitionInput(
  input: NonNullable<DefinitionBehavior['input']>,
  { behaviorData, classOf, quotes }: Reading,
): DefinitionInput | undefined {
  const form = input.form
  if (!known(FORMS, form)) return undefined
  const fields = (input.shape !== undefined && behaviorData.inputs?.[input.shape]?.fields) || []
  const gaps = sourceGaps(input.gaps)
  return {
    form,
    fields: fields.map((field) =>
      inputField(field, {
        read: input.read?.includes(field.name) ? true : input.escapes ? undefined : false,
        uses: input.uses?.[field.name] ?? [],
        classOf,
        quotes,
      }),
    ),
    ...(gaps.length > 0 ? { gaps } : {}),
  }
}

function inputField(
  field: InputField,
  args: {
    read: boolean | undefined
    uses: readonly InputUse[]
    classOf: (key: string) => string
    quotes: Quotes | undefined
  },
): DefinitionInputField {
  const declared = args.quotes?.field(field, field.name) ?? {}
  const kind = field.kind
  return {
    name: field.name,
    optional: field.optional,
    ...(declared.type !== undefined ? { type: declared.type } : {}),
    kind: known(INPUT_KINDS, kind) ? kind : 'unknown',
    ...(field.literals ? { literals: [...field.literals] } : {}),
    ...(declared.doc ? { doc: declared.doc } : {}),
    file: field.file,
    line: field.line,
    ...(args.read !== undefined ? { read: args.read } : {}),
    uses: args.uses.flatMap((use) => {
      const mapped = inputUse(use, args.classOf)
      return mapped ? [mapped] : []
    }),
  }
}

function inputUse(use: InputUse, classOf: (key: string) => string): DefinitionInputUse | undefined {
  const kind = use.kind
  if (!known(USE_KINDS, kind)) return undefined
  return {
    kind,
    class: classOf(use.class),
    ...(use.property !== undefined ? { property: use.property } : {}),
    verb: use.verb,
    ...(use.path ? { path: [...use.path] } : {}),
    file: use.file,
    line: use.line,
  }
}

function integrationLink(
  key: string,
  integration: IntegrationBehavior,
  reading: IntegrationReading,
): IntegrationLink {
  const { quotes, unbounded } = reading
  const at = integration.declaration
  const declared = (at && quotes?.declaration(at)) || {}
  const providers = integration.providers?.map((provider) => providerLink(key, provider, reading))
  return {
    key,
    ...(integration.id !== undefined ? { id: integration.id } : {}),
    ...(declared.name ? { name: declared.name } : {}),
    ...(at ? { file: at.file, line: at.line } : {}),
    ...(declared.doc ? { doc: declared.doc } : {}),
    ...(integration.operations
      ? {
          operations: Object.entries(integration.operations).map(([name, operation]) => ({
            name,
            replay: (operation.replay ?? []).filter((replay) => known(REPLAYS, replay)),
            line: operation.line,
          })),
        }
      : {}),
    ...(providers ? { providers } : unbounded ? { providersUnbounded: true } : {}),
  }
}

/** What reads every Integration alike: the quotes, and what the data says of all their Providers. */
interface IntegrationReading {
  quotes: Quotes | undefined
  /**
   * the reading could not bound some `providers` entry (`provider-unresolved`): a Runtime that
   * declares a `providers` map names every Integration in it, so an Integration it lists none for
   * is one of those
   */
  unbounded: boolean
  /** the Provider id the deployed runtime binds, by Integration key (`activeProviders`) */
  active: Readonly<Record<string, string>> | undefined
  /** the Domain the data is of, by which a Provider's calls are keyed */
  origin: string
  /** whether the data reads what Providers call (1.5.0) */
  readsCalls: boolean
}

/**
 * A Provider the runtime may bind to an Integration `key`, by the identity its `defineProvider`
 * declares and the icon the behavior data carries, which the SDK admitted, with the callables its
 * implementation calls where the data reads them. Where the sources are at hand, the doc above
 * its declaration says what it is.
 */
function providerLink(
  key: string,
  provider: IntegrationProvider,
  { quotes, active, origin, readsCalls }: IntegrationReading,
): IntegrationProviderLink {
  const at = provider.declaration
  const doc = quotes?.declaration(at).doc
  const sites = callSites(provider.sites, origin)
  const gaps = sourceGaps(provider.gaps)
  return {
    id: provider.id,
    name: provider.name,
    ...(provider.icon !== undefined ? { icon: provider.icon } : {}),
    file: at.file,
    line: at.line,
    ...(doc ? { doc } : {}),
    ...(active?.[key] === provider.id ? { active: true as const } : {}),
    ...(readsCalls
      ? { calls: (provider.calls ?? []).map((called) => callableKeyOf(origin, called)).sort() }
      : {}),
    ...(sites.length > 0 ? { sites } : {}),
    ...(gaps.length > 0 ? { gaps } : {}),
  }
}

/**
 * The Views of the Domain `origin` the behavior data reads the code of, by slug: what each runs and
 * calls, keyed as Studio keys them. Another Domain's View is not this Domain's to show.
 */
function viewLinks(
  origin: string,
  views: Readonly<Record<string, ViewBehavior>>,
): ViewBehaviorLink[] {
  const prefix = `${origin}:view.`
  return Object.entries(views)
    .flatMap(([key, view]): ViewBehaviorLink[] =>
      key.startsWith(prefix)
        ? [
            {
              slug: key.slice(prefix.length),
              queries: [...(view.queries ?? [])],
              mutations: [...(view.mutations ?? [])],
              calls: (view.calls ?? []).map((called) => callableKeyOf(origin, called)).sort(),
              sites: callSites(view.sites, origin),
              gaps: sourceGaps(view.gaps),
            },
          ]
        : [],
    )
    .sort((left, right) => left.slug.localeCompare(right.slug))
}
