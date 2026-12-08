/**
 * Shared schema and introspection contracts.
 *
 * Studio's IR remains a lossy render projection. Canonical reference identity
 * is owned by `../schema/identity`; SDK admission owns schema semantics.
 */

import type { DependencyState } from './dependencies'
import type { DomainRequirements, ReleaseFacts } from './release'

import {
  classRefKey,
  isIrClassRef,
  type IrClassKey,
  type IrClassRef,
  type IrSchemaRef,
} from '../schema/identity'

export interface JsonSchema {
  type?: string | string[]
  enum?: (string | number | boolean | null)[]
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  additionalProperties?: boolean
  minimum?: number
  maximum?: number
  format?: string
  description?: string
  $ref?: string
  [k: string]: unknown
}

const NODE_PATH_SCHEMA_ID = 'https://schemas.astrale.ai/graph/1/node-path'

/** Structural form emitted by the V1 DSL for a graph Node path. */
export function isNodePathSchema(schema: JsonSchema): boolean {
  return schema.$ref === NODE_PATH_SCHEMA_ID && Object.hasOwn(schema, 'x-astrale-path')
}

/**
 * The Classes a Node path value schema accepts, as exact Definition coordinates.
 *
 * `x-astrale-path.accepts` is where the V1 DSL records what a `→node` field may point
 * at, and it is the only place a standalone Function names the Classes it works on —
 * a Function declares no receiver, so this is what ties it to the schema.
 */
export function nodePathAccepts(schema: JsonSchema): IrClassRef[] {
  if (!isNodePathSchema(schema)) return []
  const path = schema['x-astrale-path']
  if (typeof path !== 'object' || path === null) return []
  const accepts = (path as { accepts?: unknown }).accepts
  return Array.isArray(accepts) ? accepts.filter(isIrClassRef) : []
}

/**
 * The Classes a callable's input or output names: the Node paths it is or lists, or its
 * fields are or list, as exact Definition coordinates, each once, in declaration order.
 */
export function nodePathsIn(schema: JsonSchema | undefined): IrClassRef[] {
  if (schema === undefined) return []
  // a list of references carries the path schema on its items, not on itself
  const isOrLists = (value: JsonSchema) => [
    ...nodePathAccepts(value),
    ...(value.items === undefined ? [] : nodePathAccepts(value.items)),
  ]
  const refs = [...isOrLists(schema), ...Object.values(schema.properties ?? {}).flatMap(isOrLists)]
  return [...new Map(refs.map((ref) => [classRefKey(ref), ref])).values()]
}

/** Portable form of the DSL-owned canonical schema revision. */
export type SchemaRevision = `sha256:${string}`

/** Wire-format check only; SDK admission remains the semantic proof. */
export function isSchemaRevision(value: unknown): value is SchemaRevision {
  return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value)
}

/**
 * Version of Studio's lossy canonical-schema -> render-IR projection. Persisted
 * baselines must match this value before their IR can be compared.
 */
export const STUDIO_SCHEMA_PROJECTION_VERSION = 6

export type IrCallableAuth = 'anonymous' | 'authenticated' | 'authorized'

export type IrCallableOutput =
  | { mode: 'value'; schema: JsonSchema }
  | { mode: 'stream'; item: JsonSchema }
  | { mode: 'binary' }

/** The value a callable returns, as a schema: none for binary content. */
export function callableOutputSchema({
  output,
}: {
  output: IrCallableOutput
}): JsonSchema | undefined {
  return output.mode === 'value'
    ? output.schema
    : output.mode === 'stream'
      ? output.item
      : undefined
}

export interface IrCallable {
  name: string
  input: JsonSchema
  output: IrCallableOutput
  description?: string
  auth?: IrCallableAuth
  policy?: unknown
  /** Its contract is durable (`execution: { durable: true }`): only a Workflow implements it. */
  durable?: true
  /** What starts it without a caller (`trigger: onSchedule(…)`), in its contract's order. */
  triggers?: IrTrigger[]
}

/**
 * The wall-clock minutes a schedule fires on, read in its time zone. Each field lists the sorted
 * values it matches; an absent field matches every value. `day` and `weekday` are never both set.
 */
export interface IrCalendar {
  /** 0 to 59 */
  minute?: number[]
  /** 0 to 23 */
  hour?: number[]
  /** 1 to 31 */
  day?: number[]
  /** 1 (January) to 12 */
  month?: number[]
  /** 0 (Sunday) to 6 */
  weekday?: number[]
}

/** A schedule that starts a callable: one `onSchedule(…)` of its contract. */
export interface IrScheduleTrigger {
  kind: 'schedule'
  /** its identity within its callable */
  name: string
  calendar: IrCalendar
  /** an IANA zone, or `UTC` */
  timezone: string
  /** the input every tick records; absent means `{}` */
  input?: unknown
  /** present only as `'allow'`: a tick starts while the previous one is still open */
  overlap?: 'allow'
  /** how late, in whole seconds, a tick may still start; absent means no limit */
  maxDelay?: number
}

/** What starts a callable without a caller. The Kernel reserves an event kind for later. */
export type IrTrigger = IrScheduleTrigger

/** A trigger with the callable it starts: a function's name, or `Class.method`. */
interface IrCallableTrigger {
  key: string
  trigger: IrTrigger
}

/**
 * Every trigger a Schema declares, with the callable each starts: by callable key, each
 * callable's in its contract's order.
 */
export function triggersOf(ir: Pick<SchemaIR, 'classes' | 'functions'>): IrCallableTrigger[] {
  const callables: [string, IrCallable][] = [
    ...Object.entries(ir.classes).flatMap(([owner, member]) =>
      Object.entries(member.methods).map(([name, method]): [string, IrCallable] => [
        `${owner}.${name}`,
        method,
      ]),
    ),
    ...Object.entries(ir.functions),
  ]
  return callables
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([key, callable]) => (callable.triggers ?? []).map((trigger) => ({ key, trigger })))
}

export interface IrMethod extends IrCallable {
  static: boolean
  abstract: boolean
  /** Local executable declaration; independent of the inherited contract flag. */
  executable: boolean
}

/** Standalone DSL callable projected without inventing a receiver. */
export interface IrFunction extends IrCallable {}

export interface IrEndpoint {
  name: string
  types: string[]
  /** Exact accepted Definition coordinates. `types` is the local display projection. */
  refs?: IrSchemaRef[]
  /** declared multiplicity for this end; max:null = unbounded ("many"). Absent ⇒ unconstrained. */
  cardinality?: { min: number; max: number | null }
}

export interface IrClass {
  type: 'node' | 'edge'
  name: string
  origin: string
  ref: IrClassRef
  extends?: string[]
  extendsRefs?: IrClassRef[]
  /** edges only: the two (source,target) endpoints with role names + allowed types */
  endpoints?: IrEndpoint[]
  orientation?: 'directed' | 'undirected'
  constraints?: { noSelf?: true; acyclic?: true }
  properties: Record<string, JsonSchema>
  /** Canonical `properties.required`; absence, unlike null, encodes optionality. */
  required?: string[]
  methods: Record<string, IrMethod>
  /** class-level icon: raw (lucide-style) SVG markup, `stroke="currentColor"` */
  icon?: string
  description?: string
  propertyMetadata?: Record<string, unknown>
  /** Canonical data declaration; `mediaType` is required and extensions stay lossless. */
  data?: { mediaType: string; [key: string]: unknown }
  policies?: Record<string, IrSchemaRef>
}

export interface IrImportDescriptor {
  origin: string
  ref: IrClassRef
  key: IrClassKey
}

/** A View of the Domain. Every View belongs to its Domain; none is bound to a Class or a node. */
export interface IrView {
  name: string
  description?: string
}

/**
 * A Node the Domain ships with its Schema (`core.node(Class, {...})`): a constant. It is installed
 * with the Schema and exists on every instance that runs the Domain.
 */
export interface IrCoreNode {
  /** its own coordinate: `{ origin, kind: 'core', name }`, `name` the slug it is declared under */
  ref: IrSchemaRef
  /** the Class it is a Node of: always one of the Domain's own */
  class: IrClassRef
  /** its values, by exact property key (`<origin>:class.<Class>.property.<name>`) */
  properties: Record<string, unknown>
}

/** What a core Edge joins: a constant, a Definition of the Domain, one of its Methods, or the Domain. */
export type IrCoreEndpoint =
  | IrSchemaRef
  | { kind: 'method'; owner: IrClassRef; name: string }
  | { kind: 'domain' }

/** An Edge the Domain ships with its Schema (`core.edge(source, Class, target, {...})`). */
export interface IrCoreEdge {
  class: IrClassRef
  source: IrCoreEndpoint
  target: IrCoreEndpoint
  properties: Record<string, unknown>
}

/** What the Domain ships with its Schema: its constants, by slug, and the Edges between them. */
export interface IrCore {
  nodes: Record<string, IrCoreNode>
  edges: IrCoreEdge[]
}

export interface SchemaIR {
  format: 'astrale.dsl'
  version: 'v1'
  domain: string
  classes: Record<string, IrClass>
  importsByKey: Record<IrClassKey, IrImportDescriptor>
  importedClassesByKey: Record<IrClassKey, IrClass>
  functions: Record<string, IrFunction>
  views: Record<string, IrView>
  policies: Record<string, unknown>
  dependencies: Array<{ origin: string; revision: string }>
  core: IrCore
}

export interface HandlerLink {
  owner: string
  ownerKind: 'class' | 'function'
  kind: 'action' | 'workflow'
  method: string
  static: boolean
  /** The Runtime registry or one modular Action/Workflow file. */
  wiringFile?: string
  wiringLine?: number
  /** the resolved handler file (followed from the `execute` import) */
  handlerFile?: string
  handlerLine?: number
  /** Kernel session operations the handler reaches: `query`, `get`, `auth.can`, `schema.…` */
  kernelCalls?: string[]
  /** ids of the Query and Mutation definitions the handler reaches, itself or through authored helpers */
  definitions?: string[]
  /**
   * other callables the handler names, keyed `Class.method` or the Function's name; another
   * Domain's by its origin: `<origin>:class.<Class>.<method>`, `<origin>:function.<name>`
   */
  calls?: string[]
  /** Integration operations the handler reaches the same way, keyed `key.operation` */
  integrations?: string[]
  /** where the reading cannot tell which Integration operations the handler reaches */
  integrationGaps?: SourceGap[]
  /**
   * where the handler, itself or through the helpers it calls, runs a Query or a Mutation, calls an
   * Integration or a Kernel operation, or raises a declared error, in source order. Empty when the
   * behavior data places calls and it makes none it can place; absent when it places none (behavior
   * data older than SDK behavior 1.2.0, or bounded without them): whose rights it acts with is then
   * not said
   */
  sites?: CallSite[]
  /** the errors its options declare, by code */
  errors?: Record<string, DeclaredErrorLink>
  /** false ⇒ a todo()/NotImplemented stub → "contract-only" badge */
  implemented: boolean
  /** true ⇒ resolver could not link a file → "unlinked" badge */
  unlinked?: boolean
}

/** Where some code is written: 1-based, its end excluded. */
export interface CodeSpan {
  file: string
  line: number
  column: number
  endLine: number
  endColumn: number
}

/**
 * Whose rights a call acts with: the Domain's (`executor`), the caller's (`caller`), or
 * `unknown` where the code computes it or leaves it out.
 */
export type CallAuthority = 'executor' | 'caller' | 'unknown'

/** One call a handler, a Provider or a View makes, where its code writes it. */
export interface CallSite extends CodeSpan {
  /** `call`: a Provider's or a View's call of a callable, of this Domain or another */
  kind: 'query' | 'mutation' | 'integration' | 'kernel' | 'error' | 'call'
  /**
   * the Query or Mutation id, the Integration operation as `key.operation`, the Kernel operation,
   * the error code, or the callable as `HandlerLink.calls` keys it
   */
  name: string
  /** a read's, a write's, a Kernel operation's or a Provider's call's authority */
  as?: CallAuthority
  /** where the code names that authority: the `as` option, `kernel.caller`, `kernel.self` */
  authority?: CodeSpan
}

/** A business error a handler declares. */
export interface DeclaredErrorLink {
  /** what it says, when the code writes it as a literal */
  message?: string
  file?: string
  line?: number
}

export interface SourceSpan {
  file: string
  startLine: number
  endLine: number
  doc?: string
}

/** A `defineQuery()` / `defineMutation()` declaration in the Domain's sources. */
export interface DefinitionLink {
  kind: 'query' | 'mutation'
  /** the declared id, e.g. `issues.comment.delete` */
  id: string
  /** the binding that exports it, e.g. `deleteComment` */
  name?: string
  file: string
  line: number
  /** the Classes its effects name, in the order of their first effect */
  classes: string[]
  doc?: string
  /** what its `build` does, in the order the reading meets it; absent when it meets nothing */
  effects?: DefinitionEffect[]
  /**
   * a Mutation's preconditions, one per `mutation.expect.*` call its `build` reaches, in the order
   * the reading meets them; absent when it states none
   */
  preconditions?: DefinitionPrecondition[]
  /** where the reading cannot tell what it does; absent when the effects are complete */
  gaps?: SourceGap[]
  /** what its `build` takes as input and compares each part with; absent when it has no `build` */
  input?: DefinitionInput
}

/**
 * What a definition's `build` takes as its first parameter, as the type the source declares for
 * it says, and what `build` does with each field.
 */
export interface DefinitionInput {
  /**
   * `fields`, an object, one entry per field its type declares, in declaration order; `value`, one
   * value, one entry named after the parameter; `none`, no input (no parameter, or `undefined`,
   * `null`, `void`); `unread`, a type the reading cannot resolve, with no entry and a gap
   */
  form: 'fields' | 'value' | 'none' | 'unread'
  fields: DefinitionInputField[]
  /**
   * where the reading cannot resolve the type, or a use of a part of the input leaves what it
   * follows; absent when it follows every use. The definition's own `gaps` leave these out.
   */
  gaps?: SourceGap[]
}

/**
 * What a field's declared type alone says it holds: `node`, one Node id (`NodeId`, `NodePath`);
 * `nodes`, a list of them; `value`, one plain value (a string, a number, a boolean, a literal);
 * `values`, a list of them; `unknown`, anything else (an object, a mix, a type the reading cannot
 * resolve).
 */
export type DefinitionInputKind = 'node' | 'nodes' | 'value' | 'values' | 'unknown'

/** One field of a definition's input, where its type declares it. */
export interface DefinitionInputField {
  name: string
  optional: boolean
  /** the declared type as written, on one line; absent where Studio reads no sources */
  type?: string
  kind: DefinitionInputKind
  /** the literals a `value` or `values` field takes, when its type is a union of literals */
  literals?: Array<string | number | boolean>
  doc?: string
  file: string
  line: number
  /**
   * whether `build` reads it; absent when the reading cannot tell, as when the whole input leaves
   * what it follows
   */
  read?: boolean
  /**
   * what `build` compares it with, where the reading is certain, in the order it meets them; empty
   * when it compares it with nothing, short of what a gap of the input names
   */
  uses: DefinitionInputUse[]
}

/**
 * One comparison `build` makes of an input field: `node`, it names a Node of `class`
 * (`X.get(input.f)`, `x.id.in([input.f])`, `mutation.updateNode({ node: input.f })`, an Edge's
 * `source` or `target`); `property`, it is compared with `property` of `class`
 * (`x.status.eq(input.f)`, `x.$prop.id.eq(input.f)`, `props: { equals: { status: input.f } }`, a
 * transition's `from`, `Property(X.properties.status.key).equals(input.f)`).
 */
export interface DefinitionInputUse {
  kind: 'node' | 'property'
  /** the local Class name or the exact imported key, as the IR keys them */
  class: string
  property?: string
  /** what the source calls: `get`, `is`, `eq`, `in`, `Query.from`, a builder verb (`updateNode`) */
  verb: string
  /**
   * the members below the field it takes, as `['id']` for `input.items[n].id`; absent for the
   * field itself or its items
   */
  path?: string[]
  file: string
  line: number
}

/**
 * What a precondition requires, by the SDK verb that states it (`mutation.expect.<kind>`):
 * `node`, the Node exists, of the Class, its Properties meeting `equals` and `absent`; `edge`, the
 * Edge exists between `source` and `target`, of the Class, with `slug` and those Properties;
 * `none`, no root of `range` matches; `exists`, one does; `count`, their number lies in `bounds`;
 * `unchanged`, they are exactly `ids`, in order; `query` (Query V6, deprecated), `query` answers
 * `equals`.
 */
export type DefinitionPreconditionKind =
  | 'node'
  | 'edge'
  | 'none'
  | 'exists'
  | 'count'
  | 'unchanged'
  | 'query'

/**
 * The SDK's name for one part of a precondition; `props` stands for Properties the reading cannot
 * split into `equals` and `absent`.
 */
export type PreconditionTermName =
  | 'node'
  | 'source'
  | 'target'
  | 'slug'
  | 'equals'
  | 'absent'
  | 'props'
  | 'range'
  | 'bounds'
  | 'ids'
  | 'query'

/**
 * One part of a precondition as the source writes it, whitespace folded to one line. A bare name
 * of a `const` the same file initialises reads as that initialiser. `text` is absent where Studio
 * reads no sources (a deployment's behavior data carries none).
 */
export interface PreconditionTerm {
  term: PreconditionTermName
  text?: string
}

/**
 * A precondition a Mutation's `build` states: the Kernel refuses the Mutation when it does not
 * hold. The Studio reads it from the source and checks none of it.
 */
export interface DefinitionPrecondition {
  kind: DefinitionPreconditionKind
  /** the Classes it requires something of, as the IR keys them; empty when the reading cannot tell */
  classes: string[]
  /** the name a refusal carries as `failure.precondition`, when the source gives one */
  name?: string
  /** its parts, in the order the SDK takes them; the Class is in `classes` */
  terms: PreconditionTerm[]
  file: string
  line: number
  /**
   * the conditions and loops it is stated under in the function that states it, outermost
   * first; absent when that function states it on every path
   */
  under?: PreconditionCondition[]
  /** why the reading cannot tell all of it (its Classes, a part or its name); absent when it can */
  gap?: string
}

/**
 * One condition or loop a precondition is stated under, as the source writes it: required only
 * `when` `source` holds (`if`, `?:`, `&&`, `case`, a guard that leaves before it otherwise), only
 * `unless` it holds (`else`, `||`, a guard that leaves before it when it holds), once for `each`
 * pass of a loop over `source` (`for`, `while`, an array's `forEach`, `map`…), or only when the
 * `try` it is `caught` from throws (`source` is that `try`).
 */
export interface PreconditionCondition {
  kind: 'when' | 'unless' | 'each' | 'caught'
  /**
   * folded to one line: `input.force`, `input.previousTopics`, `nextName === undefined`; absent
   * where Studio reads no sources
   */
  source?: string
  line: number
}

/**
 * What a definition does to a Class: a Mutation writes it (`create`, `update`, `delete`,
 * `transition`) or requires something of it (`expect`); a Query reads it (`read`).
 */
export type DefinitionEffectKind = 'create' | 'update' | 'delete' | 'transition' | 'expect' | 'read'

/** One thing a definition does to one Class, where its source says so. */
export interface DefinitionEffect {
  kind: DefinitionEffectKind
  /** the local Class name or the exact imported key, as the IR keys them */
  class: string
  /**
   * what the source calls: a builder verb (`createEdge`, `expect.count`, `expect.query`), a read
   * (`where`, `via`, `union`, `is`, `Query.expand`), or the name of a relation it follows
   */
  verb: string
  file: string
  line: number
  /** a transition's state Property */
  property?: string
  /** a transition's coordinates, when the source writes them as literals */
  from?: string
  event?: string
  /** the state the Class's state machine moves to from `from` on `event` */
  to?: string
  /** a read's place: where the Query starts, or what it walks through or reaches */
  role?: 'root' | 'traverse'
}

/** A place the source reading cannot follow, in plain words. */
export interface SourceGap {
  file: string
  line: number
  reason: string
  /**
   * A View's reading only: the callable the code names that no Schema it reads declares,
   * `Class.method` or a function's name
   */
  undeclared?: string
}

/** What another attempt of an Integration operation may do, as `defineIntegration.operation` declares it. */
export type IntegrationReplay = 'safe' | 'keyed' | 'unsafe'

export interface IntegrationOperationLink {
  name: string
  /** the decisions the declaration can take; empty when the reading cannot tell */
  replay: IntegrationReplay[]
  line?: number
}

/**
 * A Provider an Integration can run on, as its runtime declares it (`defineRuntime({ providers })`),
 * by the identity its `defineProvider` declares: read from the declaration, never guessed.
 */
export interface IntegrationProviderLink {
  /** the `defineProvider` id, e.g. `github` */
  id: string
  /** its name, e.g. `GitHub` */
  name: string
  /**
   * the icon it declares (`defineProvider(integration, { id, name, icon })`): one admitted SVG of
   * at most 8192 UTF-8 bytes, drawn for 16 to 24 px. Absent when it declares none, when the data
   * is older, or when its declaration computes it and the build that served the data did not bind
   * it: Build binds none.
   */
  icon?: string
  /** where its `defineProvider` declares it */
  file: string
  line: number
  /** what it is: the doc above its declaration, where the sources are at hand */
  doc?: string
  /**
   * the one the deployed runtime binds, where its deployment says which: the Provider its
   * environment data names for the Integration. Never in Build, where none is bound yet.
   */
  active?: true
  /**
   * the callables its implementation calls through the `execution.invoke` an operation is handed,
   * keyed as `HandlerLink.calls`; empty when it calls none. Absent when the behavior data does not
   * read Providers' calls (older than SDK behavior 1.5.0): what it calls is then not known
   */
  calls?: string[]
  /** where it calls them: `call` sites, as the caller */
  sites?: CallSite[]
  /** where the reading cannot tell what it calls: `calls` is then not all of them */
  gaps?: SourceGap[]
}

/** An Integration the Domain's runtime declares, under the key its handlers reach it by. */
export interface IntegrationLink {
  /** `context.integrations.<key>` */
  key: string
  /** the `defineIntegration` id, e.g. `admin.machine-lifecycle` */
  id?: string
  /** the binding that exports the declaration */
  name?: string
  file?: string
  line?: number
  doc?: string
  /** absent when the declaration could not be read */
  operations?: IntegrationOperationLink[]
  /**
   * every Provider its runtime may bind to it, in code-point order of id: the one it names, or
   * each it picks among when it deploys. Never part of them: absent when the runtime declares none,
   * or when the reading cannot bound them (`providersUnbounded`)
   */
  providers?: IntegrationProviderLink[]
  /** its runtime binds a Provider the reading cannot bound to `defineProvider` declarations */
  providersUnbounded?: true
}

/**
 * One name of the environment a Domain's Runtime declares (`defineRuntime({ environment })`): what
 * a deployment binds, never its value.
 */
export interface EnvironmentNameLink {
  /** the binding name, e.g. `GITHUB_TOKEN` */
  name: string
  /** `secret` or `variable`; a kind a later SDK adds is kept as written */
  kind: string
  /** whether every Environment must set it: false when it is optional or has a default */
  required: boolean
  /** a variable's declared default, which is part of the code; never on a secret */
  default?: string
  /** the key of the Integration whose Provider uses it; absent: the Domain's own code */
  integration?: string
}

/**
 * What a Domain's Runtime declares of its environment: its names (`declared`); nothing, as a
 * Runtime that types it with an interface only (`undeclared`); or what cannot be known, and why
 * (`unknown`).
 */
export type DomainEnvironment =
  | { status: 'declared'; names: EnvironmentNameLink[] }
  | { status: 'undeclared' }
  | { status: 'unknown'; reason: string }

/**
 * What a View's frontend runs and calls, as the behavior data reads the code its route's document
 * loads (SDK behavior 1.5.0). Views one document serves share it.
 */
export interface ViewBehaviorLink {
  /** the View's slug, as `IrView` keys it */
  slug: string
  /** ids of the Queries it runs */
  queries: string[]
  /** ids of the Mutations it runs */
  mutations: string[]
  /** the callables it calls, of this Domain or another, keyed as `HandlerLink.calls` */
  calls: string[]
  /** where it names them: `query`, `mutation` and `call` sites */
  sites: CallSite[]
  /** where the reading cannot tell what it calls: the lists are then not all of it */
  gaps: SourceGap[]
}

export interface SchemaOverlay {
  handlerLinks: HandlerLink[]
  definitions: DefinitionLink[]
  integrations: IntegrationLink[]
  /**
   * each View its frontend's code is read for, by the behavior data: absent when the data reads
   * none (no frontend, one whose code is not in the Project, or data older than 1.5.0)
   */
  views?: ViewBehaviorLink[]
  /**
   * the environment its Runtime declares: read from its code in Build, from what its deployment
   * serves elsewhere; absent when nothing was read, as for the Kernel
   */
  environment?: DomainEnvironment
  /**
   * what its release requires, read from its code in Build (`requirements({ roles, scopes })`);
   * absent elsewhere, where the release says it (`StudioSchemaBundle.release`)
   */
  requirements?: DomainRequirements
  /** Keyed by Class, Property, Method, Function, Policy, View, or Core anchor. */
  sourceSpans: Record<string, SourceSpan>
}

/**
 * Why a Domain could not be read, classified where the failure happens:
 *
 * - `dependencies`: its packages are not installed as its lockfile pins them, or an installed
 *   `@astrale-os/*` package does not provide what its sources import. `dependencies` is the state
 *   the read saw; absent for the read-only Kernel, which no single Domain owns.
 * - `source`: the Domain's own sources do not build or evaluate; `file` is where, when known.
 * - `studio`: Studio itself failed (the reader did not start, did not answer, or answered nonsense).
 * - `instance`: Live could not read the Domain from the instance (`InstanceReadReason`).
 *
 * `message` is the one thing to say; `details` keeps the raw text the reader produced.
 */
export type ReadFailure =
  | { kind: 'dependencies'; message: string; details?: string; dependencies?: DependencyState }
  | { kind: 'source'; message: string; details?: string; file?: string }
  | { kind: 'studio'; message: string; details?: string }
  | { kind: 'instance'; reason: InstanceReadReason; message: string; details?: string }

/**
 * Why Live has no Schema of a Domain from its instance:
 *
 * - `not-installed`: the instance holds no Domain of that origin, by its own answer for that origin.
 * - `no-origin`: Studio cannot read the origin the Domain's code declares, so it cannot tell
 *   which Domain of the instance it is: whether it is installed is unknown.
 * - `refused`: the user holds no proven root on the instance, or the instance refused the read.
 * - `denied`: the identity Live views the instance as may not read it (ACCESS_DENIED).
 * - `unreachable`: the instance did not answer.
 * - `unreadable`: it answered a Schema this Studio cannot decode.
 */
export type InstanceReadReason =
  | 'not-installed'
  | 'no-origin'
  | 'refused'
  | 'denied'
  | 'unreachable'
  | 'unreadable'

/** Where a Live bundle comes from: the Domain installed on one instance, at the Schema revision it runs. */
export interface InstalledSchema {
  instance: string
  origin: string
  /** absent when the Domain is not installed there */
  revision?: SchemaRevision
}

export interface StudioSchemaBundle {
  domainId: string
  /** UI/cache identity only. This is not the DSL schema revision. */
  renderFingerprint: string
  schemaMode: 'canonical-admitted' | 'canonical-preview' | 'unavailable'
  /** DSL-owned revision, present only after installed SDK admission. */
  schemaRevision?: SchemaRevision
  /** Null when the Domain could not be read (`error` says why); the overlay is then read statically. */
  ir: SchemaIR | null
  /**
   * Portable canonical V1 document emitted by the domain. `schemaMode` records
   * whether the installed SDK admitted it or Studio is rendering it as a structural
   * preview. Kept separate from the lossy render IR.
   */
  schemaRoot?: unknown
  /**
   * The canonical V1 documents of every Schema `schemaRoot` depends on, as the DSL Bundle the
   * installed SDK admitted carries them: with `schemaRoot`, the exact Bundle a rule reader reads.
   * Present only for an admitted root whose extractor reports it.
   */
  schemaClosure?: unknown[]
  overlay: SchemaOverlay
  /** Why the Schema could not be read: a render state, not a crash. */
  error?: ReadFailure | null
  extractedAt: string
  /** Read in Live: the installed Domain it is. Absent for a bundle read from code or the registry. */
  installed?: InstalledSchema
  /**
   * For a bundle without code (a Publication, or Live): `read` when its overlay is the behavior
   * data its deployment serves (`sdk.astrale.ai/behavior`), what its functions read, write and
   * call; `none` when it serves none this Studio reads. Absent for a bundle read from code.
   */
  behaviorData?: 'none' | 'read'
  /**
   * What the Domain's release binds, serves and asks, for a bundle without code (a Publication, or
   * Live); absent when it could not be read, and for a bundle read from code.
   */
  release?: ReleaseFacts
}

/**
 * The deployment adapter `astrale.config.ts` names, read statically: `unknown` when the
 * configuration computes it.
 */
export type DomainAdapter = 'astrale' | 'cloudflare' | 'unknown'

export interface ViewInfo {
  slug: string
  kind: 'inline-html' | 'spa' | 'unknown'
  mount?: string
  url?: string
  file?: string
  description?: string
  /**
   * `none`: its route declares `handshake: 'none'`, so the page it serves is handed no Kernel
   * and no identity and calls nothing of a Domain through the Shell. Absent for the default.
   */
  handshake?: 'none'
  /** what the View's code reaches; every View a Domain's anatomy lists carries it */
  reach?: ViewReach
}

/** A place in authored source: a file relative to the Domain root, and a line. */
export interface SourceSite {
  file: string
  line: number
}

/**
 * A Domain function or Method a View's code calls, keyed as the overlay keys callables:
 * `Class.method` or the function's name; a Method of a Class the Schema imports from another
 * Domain by its origin, `<origin>:class.<Class>.<method>`, as `HandlerLink.calls` keys it.
 * Handing a callable on (`useAction(…)`) calls it; reading one of its fields only names it and
 * is not a call.
 */
export interface ViewCall {
  key: string
  /** where the code names it, by file then line */
  sites: SourceSite[]
}

/** A Query or Mutation definition a View's code uses, by its declared id. */
export interface ViewDefinitionUse {
  kind: DefinitionLink['kind']
  id: string
  /** where the code names it, by file then line */
  sites: SourceSite[]
}

/**
 * A Class, node or relationship, a View's code reads: through the `read` effects of the
 * definitions it uses, or by its Class handle (`useObject`, `useRelation`).
 */
export interface ViewClassRead {
  /** the local Class name or the exact imported key, as the IR keys them */
  class: string
  /** ids of the definitions whose `read` effects name it */
  definitions: string[]
  /** where the code reads it by its Class handle */
  sites: SourceSite[]
}

/** A link a page's code writes to another page: where it leads, and the words on it when written. */
export interface ViewPageLink {
  /** the path of the page it leads to, as `ViewPage.path` */
  to: string
  /** the words on the link or the button, when the code writes them */
  label?: string
  /** where the code writes it, by file then line */
  sites: SourceSite[]
}

/**
 * One page of a View: a route its frontend's router declares, with what the code it renders
 * reaches and where its links lead. `layout`: a route that declares no page of its own and frames
 * the pages under it; what it reaches is reached on each of them.
 */
export interface ViewPage {
  /** what names it among its View's pages: its path; for a layout, `layout:` and its path as written */
  id: string
  /** its path, normalized: `/issues/$issueId`; `/` for the first page; empty for the root layout */
  path: string
  /** what its code calls it: the component the route renders, as written (`NewIssue`) */
  name?: string
  /** the parameters its path takes, by name */
  params: string[]
  /** where the router declares it */
  file: string
  line: number
  layout?: true
  /** for a layout: the paths of the pages it frames */
  frames?: string[]
  calls: ViewCall[]
  definitions: ViewDefinitionUse[]
  reads: ViewClassRead[]
  /** the pages its links lead to, by path */
  links: ViewPageLink[]
  /** links whose target the reading cannot tell: computed, or naming no page it found */
  unresolved: SourceGap[]
}

/** How a frontend declares its pages, as the reading recognized it. */
export type ViewRouter =
  /** `createFileRoute('/path')`: TanStack Router, a route per file */
  | 'tanstack-file'
  /** `createRoute({ path, getParentRoute })`: TanStack Router, routes built in code */
  | 'tanstack-code'
  /** `<Route path element>` or route objects: React Router */
  | 'react-router'
  /** no route declaration found: the View is read as one page */
  | 'none'

/** A View's pages, read from its frontend's router; one page where it declares no route. */
export interface ViewPages {
  router: ViewRouter
  /** routes the reading found and cannot name as pages: a path the code computes */
  gaps: SourceGap[]
  /** layouts first, then pages by path */
  pages: ViewPage[]
}

/**
 * What a View's code reaches, read statically from its frontend's entry modules, never executed.
 * `read` carries the facts and, in `gaps`, every place the reading cannot tell more: a reading
 * with no facts and no gaps means the code reaches nothing. `none` states that no code serves
 * the View. `unread` states that code may serve it but the reading cannot find or read it.
 */
export type ViewReach =
  | ViewReachRead
  | { status: 'none'; reason: string }
  | { status: 'unread'; reason: string; file?: string; line?: number }

export interface ViewReachRead {
  status: 'read'
  /**
   * `view`: the facts are this View's. `frontend`: the Views in `sharedWith` start from the same
   * entry modules, so the facts are their shared frontend's, and which of them this View reaches
   * is not decidable from source.
   */
  scope: 'view' | 'frontend'
  sharedWith: string[]
  /** the modules the reading starts from, relative to the Domain root */
  entries: string[]
  /**
   * how the reading tied code to the View where its declaration does not locate it (an
   * `external` origin matched to a workspace package); absent where the declaration does
   */
  inferred?: string
  /** authored modules the reading follows from `entries` */
  files: number
  calls: ViewCall[]
  definitions: ViewDefinitionUse[]
  reads: ViewClassRead[]
  /** the used definitions declared in the View's code, which the overlay does not read */
  ownDefinitions: DefinitionLink[]
  /** where the reading cannot tell what the code reaches */
  gaps: SourceGap[]
  /** its pages and what each reaches, read from the same code */
  pages: ViewPages
}

/** Full launch context shown before Studio asks `astrale view` to resolve and open the View. */
export interface ViewRuntime {
  slug: string
  /** Opaque, short-lived handle for the exact instance shown below. */
  preparationId: string
  instance: string | null
}

export type ViewSessionResult =
  | {
      status: 'ready'
      sessionId: string
      pageUrl: string
      viewUrl: string
    }
  | { status: 'unavailable'; reason: string }

export type EnvName = 'dev' | 'prod'

/** One env var in the editor: the env.ts contract side (declared/optional/doc)
 *  merged with the `.env.<env>` file side (value). A row may be declared-only
 *  (in env.ts, not yet in the file), set, or an orphan (in the file, not env.ts). */
export interface EnvVarRow {
  name: string
  /** current value from `.env.<env>` ('' when unset or empty) */
  value: string
  /** declared as a fillable (non-binding) field in env.ts's Env interface */
  declared: boolean
  /** env.ts marks it optional (`?`). Only required (!optional) + empty raises the signal. */
  optional: boolean
  /** JSDoc on the env.ts field — the inline hint */
  doc?: string
}

/** The editable env for one env name (dev|prod): the `.env.<env>` file reconciled
 *  against env.ts. The GUI is the read-only studio's one sanctioned writer of a
 *  domain file (the explicit exception). */
export interface EnvFileModel {
  env: EnvName
  /** the secrets file, relative to the domain root (e.g. '.env.dev') */
  file: string
  /** wired via `astrale.config.ts` (`secrets: '.env.<env>'`)? false ⇒ the file is used
   *  by convention but the adapter isn't pointed at it (e.g. managed prod). */
  configured: boolean
  exists: boolean
  adapter: DomainAdapter
  rows: EnvVarRow[]
  /** declared && required && empty — the count the "needs values" signal shows */
  requiredMissing: number
}

/** What a Domain's code holds beside its Schema, as the Studio reads it without running it. */
export interface DomainAnatomy {
  /** the origin the Schema declares; '' when none is found */
  origin: string
  /** the Views its code serves, with their pages and what their code reaches */
  views: ViewInfo[]
  /** the `/ui/…` routes its client code registers, each to the component it renders */
  routes: Record<string, string>
}

/** One Node a Dataset holds. */
export interface StudioCoreNode {
  /** canonical CoreRef identity, e.g. `/:big-shop.example.dev:core.acme` */
  path: string
  /** the IR class this node instantiates (keys into StudioSchemaBundle.ir.classes) */
  className: string
  /** the node's property values, keyed by (possibly owner-qualified) property name */
  data: Record<string, unknown>
}

/** One Edge a Dataset holds, wiring two of its Nodes, or a Node and the owning Domain. */
export interface StudioCoreEdge {
  /** source Core path or owning Domain path */
  from: string
  /** target Core path or owning Domain path */
  to: string
  /** the IR edge class name (keys into StudioSchemaBundle.ir.classes, type:'edge') */
  edgeName: string
  /** edge property values, when the edge class carries data */
  data?: Record<string, unknown>
}

/** One demo Dataset declared under the project's test resources, projected like Core data. */
export interface StudioDataset {
  status: 'ready'
  /** module coordinate exactly as written in astrale.config.ts */
  path: string
  id: string
  title?: string
  description?: string
  /** the Schema origin the Dataset was admitted against */
  origin: string
  /** the DSL revision the Dataset was admitted against */
  revision: string
  /** false when the current schema bundle carries another revision (stale until re-extracted) */
  schemaMatch: boolean
  /** Canonical Schema reference key → explicitly associated Dataset Node id. */
  references: Record<string, string>
  /** `path` is the Dataset Node id; `className` is the local Class name or the exact imported key */
  nodes: StudioCoreNode[]
  edges: StudioCoreEdge[]
  /** named entry points, each resolved to one or more Node ids */
  variables: Record<string, string[]>
}

export interface StudioDatasetFailure {
  status: 'failed'
  path: string
  error: ReadFailure
}

/** Every Dataset the project references, extracted on demand and never deployed. */
export interface StudioDatasets {
  domainId: string
  datasets: (StudioDataset | StudioDatasetFailure)[]
  /** the referenced modules that declare a Draw instead: a Dataset generated at a size */
  draws?: StudioDraw[]
  extractedAt: string
}

/**
 * A Dataset declared as a Draw (`defineDraw` of the workbench's `dataset` module): Nodes generated
 * from Shapes at a size, drawn when an instance is prepared. Read from its source, never run.
 */
export interface StudioDraw {
  path: string
  id: string
  /** the sizes it is declared at, in Nodes; empty when its source does not state them plainly */
  sizes: number[]
}

/** Client-side rendering description derived from a JSON value schema. */
export type TypeDescriptor =
  | { kind: 'string' | 'number' | 'integer' | 'boolean' | 'null' | 'unknown'; optional: boolean }
  | { kind: 'enum'; values: (string | number | boolean | null)[]; optional: boolean }
  | { kind: 'array'; items: TypeDescriptor; optional: boolean }
  | {
      kind: 'object'
      fields: Record<string, TypeDescriptor>
      required: string[]
      optional: boolean
    }
  | { kind: 'ref'; target: 'node'; optional: boolean }
