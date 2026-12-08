/**
 * Project the DSL's portable Schema into Studio's deliberately smaller render
 * model. Admission and reference resolution remain owned by the Domain's
 * installed DSL; what the Domain reaches of each dependency is read from the
 * references of the Schema it admitted (`dependency-footprint.ts`).
 */
import type {
  IrCalendar,
  IrCallableAuth,
  IrCallableOutput,
  IrClass,
  IrCore,
  IrCoreEdge,
  IrCoreEndpoint,
  IrCoreNode,
  IrEndpoint,
  IrFunction,
  IrImportDescriptor,
  IrMethod,
  IrTrigger,
  IrView,
  JsonSchema,
  SchemaIR,
  SchemaRevision,
} from '../../shared/contracts/schema'
import type { IrClassKey, IrClassRef, IrSchemaRef } from '../../shared/schema/identity'

import { isSchemaRevision } from '../../shared/contracts/schema'
import {
  dependencyFootprints,
  type DependencyFootprintSchema,
  type FootprintDomain,
} from './dependency-footprint'

type AnyRecord = Record<string, unknown>

/** The portable V1 value transported across the extractor process boundary. */
export interface CanonicalDomainSchemaV1 {
  readonly format: 'astrale.dsl'
  readonly version: 'v1'
  readonly origin: string
  readonly dependencies: Readonly<
    Record<string, { readonly origin: string; readonly revision: string }>
  >
  readonly classes: Readonly<Record<string, unknown>>
  readonly functions: Readonly<Record<string, unknown>>
  readonly policies: Readonly<Record<string, unknown>>
  readonly views: Readonly<Record<string, unknown>>
  readonly core: unknown
}

interface ResolvedSchemaDomain extends FootprintDomain {
  readonly source: CanonicalDomainSchemaV1
  readonly revision: unknown
  definition(ref: IrClassRef): { readonly definition: unknown } | undefined
}

/** Runtime facade supplied by the inspected Domain, not by Studio's package. */
export interface SchemaSdk {
  readonly bundle: {
    create(input: any): unknown
    accept(input: any): {
      readonly root: CanonicalDomainSchemaV1
      readonly closure: readonly CanonicalDomainSchemaV1[]
    }
  }
  readonly schema: DependencyFootprintSchema & {
    resolve(input: any): ResolvedSchemaDomain
  }
  readonly ClassKey: {
    is(input: unknown): input is IrClassKey
    ref(input: IrClassKey): IrClassRef
  }
}

interface CanonicalSchemaExtraction {
  readonly status: 'admitted' | 'preview'
  readonly root: CanonicalDomainSchemaV1
  /** The admitted root's dependency Schemas, as the DSL Bundle carries them; null for a preview. */
  readonly closure: readonly CanonicalDomainSchemaV1[] | null
  readonly revision: SchemaRevision | null
  readonly ir: SchemaIR
}

interface ImportProjection {
  importsByKey: Record<IrClassKey, IrImportDescriptor>
  importedClassesByKey: Record<IrClassKey, IrClass>
}

export function isCanonicalDomainSchemaV1(value: unknown): value is CanonicalDomainSchemaV1 {
  const candidate = asRecord(value)
  return (
    candidate?.format === 'astrale.dsl' &&
    candidate.version === 'v1' &&
    typeof candidate.origin === 'string' &&
    candidate.origin.length > 0
  )
}

/** Find a directly exported V1 root, preferring the conventional `schema`. */
export function findCanonicalDomainSchemaExport(
  moduleExports: Record<string, unknown>,
): CanonicalDomainSchemaV1 | null {
  if (isCanonicalDomainSchemaV1(moduleExports.schema)) return moduleExports.schema
  if (isCanonicalDomainSchemaV1(moduleExports.default)) return moduleExports.default
  return (
    Object.entries(moduleExports)
      .filter((entry): entry is [string, CanonicalDomainSchemaV1] =>
        isCanonicalDomainSchemaV1(entry[1]),
      )
      .sort(([left], [right]) => left.localeCompare(right))[0]?.[1] ?? null
  )
}

/**
 * Re-admit the authored Schema as one exact DSL Bundle and resolve its Domain.
 * A V1-shaped value rejected by the installed DSL remains a best-effort local
 * preview while the author is in the middle of an edit.
 */
export function extractCanonicalSchemaFromSdk(
  sdk: SchemaSdk,
  candidate: CanonicalDomainSchemaV1,
): CanonicalSchemaExtraction {
  try {
    const admitted = sdk.bundle.accept(sdk.bundle.create(candidate))
    if (admitted.root.origin !== candidate.origin) {
      throw new TypeError('DSL Bundle admission returned another Schema root.')
    }
    const domain = sdk.schema.resolve(admitted.root)
    if (domain.source !== admitted.root || !isSchemaRevision(domain.revision)) {
      throw new TypeError('DSL resolution did not retain the admitted Schema root.')
    }
    return {
      status: 'admitted',
      root: admitted.root,
      closure: admitted.closure,
      revision: domain.revision,
      ir: projectSchema(admitted.root, projectImports(sdk, domain, admitted.closure)),
    }
  } catch {
    return {
      status: 'preview',
      root: candidate,
      closure: null,
      revision: null,
      ir: projectSchema(candidate),
    }
  }
}

function projectSchema(root: CanonicalDomainSchemaV1, imports?: ImportProjection): SchemaIR {
  return {
    format: 'astrale.dsl',
    version: 'v1',
    domain: root.origin,
    classes: Object.fromEntries(
      entriesOf(root.classes).map(([name, value]) => [
        name,
        projectClass(root.origin, name, value),
      ]),
    ),
    importsByKey: imports?.importsByKey ?? {},
    importedClassesByKey: imports?.importedClassesByKey ?? {},
    functions: Object.fromEntries(
      entriesOf(root.functions).map(([name, value]) => [name, projectFunction(name, value)]),
    ),
    views: Object.fromEntries(
      entriesOf(root.views).map(([name, value]) => [name, projectView(name, value)]),
    ),
    policies: recordCopy(root.policies),
    dependencies: Object.values(root.dependencies ?? {}).map(({ origin, revision }) => ({
      origin,
      revision,
    })),
    core: projectCore(root.core),
  }
}

/**
 * What the Domain ships with its Schema, as Studio reads it: each constant whose coordinates are
 * well formed, and each Edge whose Class and ends are. A preview's partial edit drops what it
 * cannot read rather than failing the whole Schema.
 */
export function projectCore(value: unknown): IrCore {
  const core = asRecord(value)
  const nodes: Record<string, IrCoreNode> = {}
  for (const [slug, raw] of entriesOf(core?.nodes)) {
    const node = asRecord(raw)
    const ref = definitionRefOf(node?.ref)
    const owner = classRef(node?.class)
    if (!node || ref?.kind !== 'core' || owner === null) continue
    nodes[slug] = { ref, class: owner, properties: recordCopy(node.properties) }
  }
  const edges = arrayOf(core?.edges).flatMap((raw): IrCoreEdge[] => {
    const edge = asRecord(raw)
    const owner = classRef(edge?.class)
    const source = coreEndpoint(edge?.source)
    const target = coreEndpoint(edge?.target)
    if (!edge || owner === null || source === null || target === null) return []
    return [{ class: owner, source, target, properties: recordCopy(edge.properties) }]
  })
  return { nodes, edges }
}

function coreEndpoint(value: unknown): IrCoreEndpoint | null {
  const endpoint = asRecord(value)
  if (endpoint?.kind === 'domain') return { kind: 'domain' }
  if (endpoint?.kind === 'method') {
    const owner = classRef(endpoint.owner)
    return owner && typeof endpoint.name === 'string'
      ? { kind: 'method', owner, name: endpoint.name }
      : null
  }
  return definitionRefOf(endpoint)
}

function projectImports(
  sdk: SchemaSdk,
  domain: ReturnType<SchemaSdk['schema']['resolve']>,
  closure: readonly CanonicalDomainSchemaV1[],
): ImportProjection {
  const importsByKey = {} as Record<IrClassKey, IrImportDescriptor>
  const importedClassesByKey = {} as Record<IrClassKey, IrClass>

  // What the Domain reaches of each dependency, inherited members included: only those Classes
  // are imported.
  const footprints = dependencyFootprints(sdk.schema, domain, closure)
  for (const dependency of closure) {
    for (const candidate of footprints.get(dependency.origin) ?? []) {
      if (!sdk.ClassKey.is(candidate)) continue
      const ref = sdk.ClassKey.ref(candidate)
      const definition = domain.definition(ref)
      if (!definition) continue
      const key = candidate as IrClassKey
      importsByKey[key] = { origin: ref.origin, ref, key }
      importedClassesByKey[key] = projectClass(ref.origin, ref.name, definition.definition)
    }
  }
  return { importsByKey, importedClassesByKey }
}

/**
 * The IR with the Classes of other Domains that `keys` name (`<origin>:class.<Class>`) and it does
 * not hold yet, each projected from the dependency Schema in `closure` that declares it. The DSL's
 * footprint holds what the Schema reaches; a Domain's code may also read or call a Class of a
 * dependency that no part of its Schema names, such as a Query over another Domain's Class. Such a
 * Class joins the Classes Studio resolves (`importedClassesByKey`), not the footprint
 * (`importsByKey`): Structure still draws only what the Schema reaches. A key no Schema of the
 * closure declares is left out; the IR is returned as it is when nothing is added.
 */
export function withDependencyClasses(
  ir: SchemaIR,
  closure: readonly unknown[] | null | undefined,
  keys: Iterable<string>,
): SchemaIR {
  const declaring = new Map(
    (closure ?? []).filter(isCanonicalDomainSchemaV1).map((schema) => [schema.origin, schema]),
  )
  const added: Record<IrClassKey, IrClass> = {}
  for (const key of new Set(keys)) {
    const match = /^([^:]+):class\.([^.]+)$/.exec(key)
    if (!match) continue
    const [, origin, name] = match as unknown as [string, string, string]
    const declared = declaring.get(origin)?.classes
    if (origin === ir.domain || declared === undefined || !Object.hasOwn(declared, name)) continue
    if (ir.importedClassesByKey[key as IrClassKey] !== undefined) continue
    added[key as IrClassKey] = projectClass(origin, name, declared[name])
  }
  return Object.keys(added).length === 0
    ? ir
    : { ...ir, importedClassesByKey: { ...ir.importedClassesByKey, ...added } }
}

function projectClass(origin: string, name: string, value: unknown): IrClass {
  const declaration = asRecord(value) ?? {}
  const kind = declaration.kind === 'edge' ? 'edge' : 'node'
  const extendsRefs = refsOf(declaration.extends)
  const propertyEntries = entriesOf(declaration.properties).map(
    ([propertyName, raw]) => [propertyName, asRecord(raw)] as const,
  )
  const propertyMetadata = Object.fromEntries(
    propertyEntries.map(([propertyName, property]) => {
      const member = { ...(property ?? {}) }
      delete member.schema
      return [propertyName, jsonCopy(member)]
    }),
  )
  const data = dataDeclaration(declaration.data)
  const policies = Object.fromEntries(
    entriesOf(declaration.policies).flatMap(([policyName, raw]) => {
      const ref = definitionRefOf(raw)
      return ref ? [[policyName, ref]] : []
    }),
  )
  return {
    type: kind,
    name,
    origin,
    ref: { origin, kind: 'class', name },
    extends: extendsRefs.map((ref) => ref.name),
    extendsRefs,
    properties: Object.fromEntries(
      propertyEntries.map(([propertyName, property]) => [
        propertyName,
        studioSchema(property?.schema),
      ]),
    ),
    required: propertyEntries.flatMap(([propertyName, property]) =>
      property?.required === true ? [propertyName] : [],
    ),
    methods: Object.fromEntries(
      entriesOf(declaration.methods).map(([methodName, raw]) => [
        methodName,
        projectMethod(methodName, raw, declaration.abstract === true),
      ]),
    ),
    ...(kind === 'edge' ? edgeFields(declaration) : {}),
    // the SDK lets a Class carry its own glyph; without this the schema declared one
    // and every surface still drew the generic box
    ...(typeof declaration.icon === 'string' ? { icon: declaration.icon } : {}),
    ...(typeof declaration.description === 'string'
      ? { description: declaration.description }
      : {}),
    ...(Object.keys(propertyMetadata).length === 0 ? {} : { propertyMetadata }),
    ...(data ? { data } : {}),
    ...(Object.keys(policies).length === 0 ? {} : { policies }),
  }
}

function projectMethod(name: string, value: unknown, ownerAbstract: boolean): IrMethod {
  const declaration = asRecord(value) ?? {}
  return {
    ...projectFunction(name, declaration),
    static: declaration.static === true,
    abstract: declaration.abstract === true,
    executable: declaration.abstract !== true || !ownerAbstract,
  }
}

function projectFunction(name: string, value: unknown): IrFunction {
  const declaration = asRecord(value) ?? {}
  const auth = callableAuth(declaration.auth)
  const triggers = callableTriggers(declaration.trigger)
  return {
    name,
    input: studioSchema(declaration.input),
    output: callableOutput(declaration.output),
    ...(typeof declaration.description === 'string'
      ? { description: declaration.description }
      : {}),
    ...(auth === undefined ? {} : { auth }),
    ...(declaration.policy === undefined ? {} : { policy: jsonCopy(declaration.policy) }),
    ...(asRecord(declaration.execution)?.durable === true ? { durable: true as const } : {}),
    ...(triggers.length > 0 ? { triggers } : {}),
  }
}

/** The triggers a callable's contract declares, as Studio reads them: kinds it knows, well formed. */
function callableTriggers(value: unknown): IrTrigger[] {
  return arrayOf(value).flatMap((each): IrTrigger[] => {
    const trigger = asRecord(each)
    const calendar = asRecord(trigger?.calendar)
    if (
      trigger?.kind !== 'schedule' ||
      typeof trigger.name !== 'string' ||
      typeof trigger.timezone !== 'string' ||
      calendar === null
    ) {
      return []
    }
    const fields: IrCalendar = {}
    for (const field of CALENDAR_FIELDS) {
      const values = calendar[field]
      if (values === undefined) continue
      if (!Array.isArray(values) || !values.every(Number.isInteger)) return []
      fields[field] = [...(values as number[])]
    }
    return [
      {
        kind: 'schedule',
        name: trigger.name,
        calendar: fields,
        timezone: trigger.timezone,
        ...(trigger.input === undefined ? {} : { input: jsonCopy(trigger.input) }),
        ...(trigger.overlap === 'allow' ? { overlap: 'allow' as const } : {}),
        ...(typeof trigger.maxDelay === 'number' ? { maxDelay: trigger.maxDelay } : {}),
      },
    ]
  })
}

const CALENDAR_FIELDS = ['minute', 'hour', 'day', 'month', 'weekday'] as const

function projectView(name: string, value: unknown): IrView {
  const declaration = asRecord(value) ?? {}
  return {
    name,
    ...(typeof declaration.description === 'string'
      ? { description: declaration.description }
      : {}),
  }
}

function edgeFields(
  declaration: AnyRecord,
): Pick<IrClass, 'endpoints' | 'orientation' | 'constraints'> {
  const orientation = declaration.orientation === 'undirected' ? 'undirected' : 'directed'
  const endpoints = asRecord(declaration.endpoints)
  const projected =
    orientation === 'undirected'
      ? arrayOf(declaration.endpoints).map((endpoint) => projectEndpoint(endpoint, 'incident'))
      : [
          projectEndpoint(endpoints?.source, 'outgoing'),
          projectEndpoint(endpoints?.target, 'incoming'),
        ]
  const constraints = asRecord(declaration.constraints)
  return {
    endpoints: projected,
    orientation,
    constraints: {
      ...(constraints?.noSelf === true ? { noSelf: true } : {}),
      ...(constraints?.acyclic === true ? { acyclic: true } : {}),
    },
  }
}

function projectEndpoint(
  value: unknown,
  cardinality: 'outgoing' | 'incoming' | 'incident',
): IrEndpoint {
  const endpoint = asRecord(value) ?? {}
  const refs = refsOf(endpoint.accepts)
  const count = endpoint[cardinality]
  return {
    name: typeof endpoint.role === 'string' ? endpoint.role : '',
    types: refs.map((ref) => ref.name),
    refs,
    ...(count === '0..*' || count === '1..*' || count === '0..1' || count === '1'
      ? { cardinality: edgeCount(count) }
      : {}),
  }
}

function edgeCount(value: '0..*' | '1..*' | '0..1' | '1'): IrEndpoint['cardinality'] {
  if (value === '0..*') return { min: 0, max: null }
  if (value === '1..*') return { min: 1, max: null }
  if (value === '0..1') return { min: 0, max: 1 }
  return { min: 1, max: 1 }
}

function callableOutput(value: unknown): IrCallableOutput {
  const output = asRecord(value)
  if (output?.mode === 'stream') return { mode: 'stream', item: studioSchema(output.item) }
  if (output?.mode === 'binary') return { mode: 'binary' }
  return { mode: 'value', schema: studioSchema(output?.schema) }
}

function callableAuth(value: unknown): IrCallableAuth | undefined {
  return value === 'anonymous' || value === 'authenticated' || value === 'authorized'
    ? value
    : undefined
}

function refsOf(value: unknown): IrClassRef[] {
  return arrayOf(value)
    .map(classRef)
    .filter((ref): ref is IrClassRef => ref !== null)
}

function classRef(value: unknown): IrClassRef | null {
  const ref = definitionRefOf(value)
  return ref?.kind === 'class' ? { origin: ref.origin, kind: 'class', name: ref.name } : null
}

function definitionRefOf(value: unknown): IrSchemaRef | null {
  const ref = asRecord(value)
  if (typeof ref?.origin !== 'string' || typeof ref.name !== 'string') return null
  if (
    ref.kind !== 'class' &&
    ref.kind !== 'function' &&
    ref.kind !== 'policy' &&
    ref.kind !== 'view' &&
    ref.kind !== 'core'
  ) {
    return null
  }
  return { origin: ref.origin, kind: ref.kind, name: ref.name }
}

function dataDeclaration(
  value: unknown,
): { mediaType: string; [key: string]: unknown } | undefined {
  const data = asRecord(value)
  return typeof data?.mediaType === 'string'
    ? (jsonCopy(data) as { mediaType: string; [key: string]: unknown })
    : undefined
}

function studioSchema(value: unknown): JsonSchema {
  if (value === true) return {}
  if (value === false) return { not: {} }
  return (jsonCopy(asRecord(value) ?? {}) ?? {}) as JsonSchema
}

function recordCopy(value: unknown): Record<string, unknown> {
  const record = asRecord(value)
  return record === null ? {} : (jsonCopy(record) as Record<string, unknown>)
}

function jsonCopy(value: unknown): any {
  if (Array.isArray(value)) return value.map(jsonCopy)
  const record = asRecord(value)
  return record === null
    ? value
    : Object.fromEntries(Object.entries(record).map(([key, item]) => [key, jsonCopy(item)]))
}

function entriesOf(value: unknown): [string, unknown][] {
  return Object.entries(asRecord(value) ?? {})
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function asRecord(value: unknown): AnyRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as AnyRecord)
    : null
}
