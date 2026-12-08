/**
 * What a Domain reaches in each Domain of its closure: every Key it can name, through the definitions
 * it declares, the members of each Class among them (inherited members included), and what those
 * name. The parents and endpoints of a Class are reached from one that extends or instantiates it.
 *
 * Studio walks the references of the canonical Schema itself, the way the DSL's dependency scope of
 * `schema.compatibility.compareMeaning` did (`reached` in kernel-dsl
 * `v1/schema/compatibility/legacy/compare-meaning.ts`, with the collectors of
 * `v1/schema/resolution/origins.ts`). That call is deprecated with the whole-state compatibility of
 * kernel#2192. Studio runs the SDK of the Domain it inspects, so a Domain built with an SDK older
 * than that API keeps its own answer.
 */

import { asJsonRecord } from '../../shared/json'

/** A canonical V1 Schema, read field by field: its SDK admitted it. */
interface FootprintSource {
  readonly origin: string
  readonly classes: Readonly<Record<string, unknown>>
  readonly functions: Readonly<Record<string, unknown>>
  readonly policies: Readonly<Record<string, unknown>>
  readonly core: unknown
}

/** A Class as the inspected SDK resolves it: its members, inherited ones included. */
interface FootprintClass {
  readonly properties: Iterable<{ readonly key: string }>
  readonly methods: Iterable<{ readonly key: string; readonly definition: unknown }>
  readonly static: {
    readonly methods: Iterable<{ readonly key: string; readonly definition: unknown }>
  }
}

/** The resolved Domain whose footprint is read: it resolves every definition of its closure. */
export interface FootprintDomain {
  readonly source: FootprintSource
  definition(ref: {
    readonly origin: string
    readonly kind: 'class'
    readonly name: string
  }): unknown
}

export interface DependencyFootprintSchema {
  readonly compatibility?: {
    /** Present from the SDK that judges whole states (kernel#2192): the walk answers. */
    readonly schemaIssues?: unknown
    /** @deprecated in that SDK; the answer of an older one. */
    compareMeaning?(request: {
      readonly scope: { readonly kind: 'dependency'; readonly dependent: any }
      readonly target: any
    }): {
      readonly entries: readonly {
        readonly subject: { readonly key: unknown }
        readonly observations: readonly { readonly before?: unknown }[]
      }[]
    }
  }
}

/**
 * The Keys `domain` reaches in each Domain of `closure`, by origin, in the order they are reached.
 * Throws when the Schema is not one the walk can read; the caller then shows it as a preview.
 */
export function dependencyFootprints(
  schema: DependencyFootprintSchema,
  domain: FootprintDomain,
  closure: readonly FootprintSource[],
): ReadonlyMap<string, readonly unknown[]> {
  const compatibility = schema.compatibility
  const legacy =
    compatibility?.schemaIssues === undefined ? compatibility?.compareMeaning : undefined
  if (legacy !== undefined) {
    return new Map(
      closure.map((dependency) => {
        const comparison = legacy.call(compatibility, {
          scope: { kind: 'dependency', dependent: domain.source },
          target: dependency,
        })
        // Target-only additions have no meaning used by the dependent.
        const keys = comparison.entries
          .filter(({ observations }) => observations.some(({ before }) => before !== undefined))
          .map(({ subject }) => subject.key)
        return [dependency.origin, keys] as const
      }),
    )
  }
  const reached = [...reach(domain, closure)]
  return new Map(
    closure.map(
      (dependency) =>
        [dependency.origin, reached.filter((key) => originOf(key) === dependency.origin)] as const,
    ),
  )
}

/** Where a definition is named: from a Class that extends it, or from a Core fact, it is inherited. */
type Site = 'extends' | 'endpoint' | 'value' | 'policy' | 'pattern' | 'core'
type Add = (named: unknown, site: Site) => void

interface Ref {
  readonly origin: string
  readonly kind: string
  readonly name: string
}

function reach(domain: FootprintDomain, closure: readonly FootprintSource[]): ReadonlySet<string> {
  const sources = new Map<string, FootprintSource>(
    [...closure, domain.source].map((source) => [source.origin, source] as const),
  )
  const keys = new Set<string>()
  const visited = new Set<string>()
  const visit = (key: string, mode: string, follow: () => void): void => {
    keys.add(key)
    if (visited.has(`${key} ${mode}`)) return
    visited.add(`${key} ${mode}`)
    follow()
  }
  const add: Add = (named, site) => {
    const ref = definitionOf(named)
    if (ref === undefined) return
    const source = sources.get(ref.origin)
    const key = `${ref.origin}:${ref.kind}.${ref.name}`
    if (ref.kind !== 'class') {
      visit(key, '', () => {
        if (ref.kind === 'function') callableRefs(source?.functions[ref.name], add)
        if (ref.kind === 'policy') policyDefinitionRefs(source?.policies[ref.name], add)
        if (ref.kind === 'core' && source !== undefined) coreNodeRefs(source, ref.name, add)
      })
      return
    }
    const declaration = asJsonRecord(source?.classes[ref.name])
    const inherits = site === 'extends' || site === 'core'
    visit(key, inherits ? 'inherits' : '', () => {
      const type = domain.definition({ origin: ref.origin, kind: 'class', name: ref.name }) as
        | FootprintClass
        | undefined
      if (type === undefined) throw new TypeError(`${key} does not resolve in its closure.`)
      for (const { key: property } of type.properties) keys.add(property)
      for (const { key: method, definition } of [...type.methods, ...type.static.methods])
        visit(method, '', () => callableContractRefs(definition, add))
      classPolicyRefs(declaration, add)
      if (inherits) inheritedRefs(declaration, add)
    })
  }

  const root = domain.source
  for (const value of Object.values(root.classes)) {
    const declaration = asJsonRecord(value)
    inheritedRefs(declaration, add)
    classPolicyRefs(declaration, add)
    if (declaration?.kind === 'node')
      for (const method of Object.values(asJsonRecord(declaration.methods) ?? {}))
        callableRefs(method, add)
  }
  for (const declaration of Object.values(root.functions)) callableRefs(declaration, add)
  for (const declaration of Object.values(root.policies)) policyDefinitionRefs(declaration, add)
  coreRefs(root, add)
  return keys
}

/** The definition a reference names: a Method is named through its owner Class. */
function definitionOf(named: unknown): Ref | undefined {
  const value = asJsonRecord(named)
  if (value?.kind === 'method') return definitionOf(value.owner)
  return value !== undefined &&
    typeof value.origin === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.name === 'string'
    ? (value as unknown as Ref)
    : undefined
}

function inheritedRefs(declaration: Record<string, unknown> | undefined, add: Add): void {
  for (const ref of list(declaration?.extends)) add(ref, 'extends')
  if (declaration?.kind === 'edge') endpointRefs(declaration, add)
}

/** The Classes each end of an Edge Class accepts, directed or not. */
function endpointRefs(declaration: Record<string, unknown>, add: Add): void {
  const endpoints = declaration.endpoints
  const ends =
    declaration.orientation === 'directed'
      ? [asJsonRecord(endpoints)?.source, asJsonRecord(endpoints)?.target]
      : list(endpoints).slice(0, 2)
  for (const end of ends) for (const ref of list(asJsonRecord(end)?.accepts)) add(ref, 'endpoint')
}

const CLASS_OPERATIONS = ['read', 'traverse', 'create', 'update', 'delete'] as const

function classPolicyRefs(declaration: Record<string, unknown> | undefined, add: Add): void {
  const policies = asJsonRecord(declaration?.policies)
  for (const operation of CLASS_OPERATIONS) {
    const policy = asJsonRecord(policies?.[operation])
    if (policy === undefined) continue
    if ('check' in policy || 'sameNode' in policy || isComposition(policy))
      policyCheckRefs(policy, add)
    else add(policy, 'policy')
  }
}

/** A Function or a Method: its contract, and the Policy checks that guard it. */
function callableRefs(declaration: unknown, add: Add): void {
  callableContractRefs(declaration, add)
  const policy = asJsonRecord(asJsonRecord(declaration)?.policy)
  if (policy !== undefined) policyCheckRefs(policy, add)
}

/** References inside the contract a caller compiles against: the input and output value schemas. */
function callableContractRefs(declaration: unknown, add: Add): void {
  const callable = asJsonRecord(declaration)
  const input = asJsonRecord(callable?.input)
  valueRefs(input?.mode === 'binary' ? input.metadata : callable?.input, add)
  const output = asJsonRecord(callable?.output)
  if (output?.mode === 'value') valueRefs(output.schema, add)
  if (output?.mode === 'stream') valueRefs(output.item, add)
}

function policyDefinitionRefs(declaration: unknown, add: Add): void {
  const policy = asJsonRecord(declaration)
  for (const ref of Object.values(asJsonRecord(policy?.input) ?? {})) add(ref, 'policy')
  const expression = asJsonRecord(policy?.expression)
  if (expression === undefined) return
  if ('match' in expression) patternRefs(asJsonRecord(expression.match), add)
  else for (const ref of operands(expression)) add(ref, 'policy')
}

function patternRefs(expression: Record<string, unknown> | undefined, add: Add): void {
  if (expression === undefined) return
  if ('sameNode' in expression) return termRefs(expression.sameNode, ['left', 'right'], add)
  if ('source' in expression) {
    termRefs(expression, ['source', 'target'], add)
    add(expression.class, 'pattern')
    return
  }
  if ('exists' in expression) {
    const exists = asJsonRecord(expression.exists)
    for (const node of list(exists?.nodes)) add(variableClass(node), 'policy')
    patternRefs(asJsonRecord(exists?.where), add)
    return
  }
  for (const child of operands(expression)) patternRefs(asJsonRecord(child), add)
}

function policyCheckRefs(expression: Record<string, unknown>, add: Add): void {
  if ('sameNode' in expression) return termRefs(expression.sameNode, ['left', 'right'], add)
  if ('check' in expression) {
    add(expression.check, 'policy')
    const bindings =
      'input' in expression ? asJsonRecord(expression.input) : { object: expression.object }
    for (const operand of Object.values(bindings ?? {})) {
      const term = asJsonRecord(operand)
      if (term?.kind === 'ref') add(term.ref, 'policy')
    }
    return
  }
  for (const child of operands(expression)) {
    const next = asJsonRecord(child)
    if (next !== undefined) policyCheckRefs(next, add)
  }
}

/** The terms of a comparison that name a definition. */
function termRefs(holder: unknown, sides: readonly string[], add: Add): void {
  for (const side of sides) {
    const term = asJsonRecord(asJsonRecord(holder)?.[side])
    if (term?.kind === 'ref') add(term.ref, 'policy')
  }
}

/** The Class a Policy variable selects, when it selects one. */
function variableClass(variable: unknown): unknown {
  const value = asJsonRecord(variable)
  if (value === undefined) return undefined
  if ('class' in value) return value.class
  const selector = asJsonRecord(value.selector)
  return selector?.kind === 'any' ? undefined : selector?.class
}

function isComposition(value: Record<string, unknown>): boolean {
  return 'allOf' in value || 'anyOf' in value
}

function operands(value: Record<string, unknown>): readonly unknown[] {
  return list('allOf' in value ? value.allOf : value.anyOf)
}

function coreRefs(source: FootprintSource, add: Add): void {
  const core = asJsonRecord(source.core)
  for (const node of Object.values(asJsonRecord(core?.nodes) ?? {}))
    add(asJsonRecord(node)?.class, 'core')
  for (const value of list(core?.edges)) {
    const edge = asJsonRecord(value)
    add(edge?.class, 'core')
    for (const end of [edge?.source, edge?.target]) add(coreEndpointRef(end), 'endpoint')
  }
}

/** The Class of one Core Node, and what each Core Edge that touches it names. */
function coreNodeRefs(source: FootprintSource, name: string, add: Add): void {
  const core = asJsonRecord(source.core)
  add(asJsonRecord(asJsonRecord(core?.nodes)?.[name])?.class, 'endpoint')
  for (const value of list(core?.edges)) {
    const edge = asJsonRecord(value)
    const ends = [edge?.source, edge?.target].map(asJsonRecord)
    if (!ends.some((end) => end?.kind === 'core' && end.name === name)) continue
    add(edge?.class, 'endpoint')
    for (const end of ends) add(coreEndpointRef(end), 'endpoint')
  }
}

/** The owning Domain addresses no definition, and a Method is addressed through its owner Class. */
function coreEndpointRef(endpoint: unknown): unknown {
  const end = asJsonRecord(endpoint)
  return end?.kind === 'domain' ? undefined : end
}

/** The keywords that hold subschemas, as the DSL's value profile lists them. */
const SINGLE = new Set([
  'additionalProperties',
  'contains',
  'contentSchema',
  'else',
  'if',
  'items',
  'not',
  'propertyNames',
  'then',
  'unevaluatedItems',
  'unevaluatedProperties',
])
const ARRAY = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems'])
const MAP = new Set(['$defs', 'dependentSchemas', 'patternProperties', 'properties'])

/** The definitions a value schema accepts, never strings or objects it embeds as data. */
function valueRefs(schema: unknown, add: Add, active = new Set<object>()): void {
  const current = asJsonRecord(schema)
  if (current === undefined || active.has(current)) return
  active.add(current)
  const accepts = asJsonRecord(current['x-astrale-path'])?.accepts
  for (const candidate of list(accepts)) {
    const ref = asJsonRecord(candidate)
    if (
      typeof ref?.origin === 'string' &&
      typeof ref.kind === 'string' &&
      typeof ref.name === 'string'
    )
      add(ref, 'value')
  }
  for (const [keyword, value] of Object.entries(current)) {
    if (SINGLE.has(keyword)) valueRefs(value, add, active)
    else if (ARRAY.has(keyword)) for (const entry of list(value)) valueRefs(entry, add, active)
    else if (MAP.has(keyword))
      for (const entry of Object.values(asJsonRecord(value) ?? {})) valueRefs(entry, add, active)
  }
  active.delete(current)
}

function originOf(key: string): string {
  return key.slice(0, key.indexOf(':'))
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}
