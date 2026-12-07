/**
 * A Domain's constants: the Nodes it ships with its Schema (`core.node(Class, {...})`), installed
 * with it on every instance, and the Edges it ships between them (`core.edge`). Read from the
 * bundle's core alone, so a Schema read from code, a Publication and the Schema an instance runs
 * read alike. Pure: nothing here draws.
 */

import type { IrCoreEndpoint, IrCoreNode, StudioSchemaBundle } from '@shared/contracts/schema'

import { classRefKey, type IrClassRef } from '@shared/schema/identity'

import { type PropertyLine, propertyLines } from '../data/model'
import { dataEntries } from '../data/names'
import { domainName } from '../project/words'
import { constantId } from './constant-ids'
import { resolveClass } from './inheritance'
import { valueSchema, valueStanding } from './property-order'

/** The values that name a Node, in the order one is looked for: its name, else its title. */
const NAMING = ['name', 'displayName', 'title', 'label'] as const
/** A value that says what the Node is rather than what it holds: read apart from its values. */
const DESCRIBING = 'description'

export interface Constant {
  slug: string
  /** `constant.<slug>` */
  id: string
  /** the Class it is a Node of */
  classRef: IrClassRef
  /** its Class's selection id, `class.<name>` */
  classTarget: string
  /** what a reader calls it: its name or title, else its slug */
  label: string
  /** what it says of itself, when it holds a description */
  description?: string
  /** every value it holds, in its Class's reading order */
  values: PropertyLine[]
  /** the values that tell it apart at a glance: neither its name nor its description, first few */
  key: PropertyLine[]
}

/** One end of an Edge the Domain ships: a constant, or something else of the Domain it names. */
export type ConstantEnd =
  | { kind: 'constant'; id: string }
  | { kind: 'other'; label: string; target?: string }

export interface ConstantLink {
  /** `constant-link.<index>`, its place in the core */
  id: string
  index: number
  relation: IrClassRef
  /** the relationship's selection id */
  relationTarget: string
  /** the relationship's name, as the line says it */
  name: string
  from: ConstantEnd
  to: ConstantEnd
  values: PropertyLine[]
}

export interface Constants {
  /** in the order the Classes are declared, then the order the core lists them */
  constants: Constant[]
  byId: ReadonlyMap<string, Constant>
  links: ConstantLink[]
}

const NONE: Constants = { constants: [], byId: new Map(), links: [] }
const KEY_VALUES = 3

const known = new WeakMap<StudioSchemaBundle, Constants>()

/** The Domain's constants, read once per bundle. */
export function constantsOf(bundle: StudioSchemaBundle): Constants {
  const ir = bundle.ir
  if (!ir) return NONE
  const cached = known.get(bundle)
  if (cached) return cached
  const order = Object.keys(ir.classes)
  const entries = Object.entries(ir.core?.nodes ?? {}).map(([slug, node]) => ({ slug, node }))
  // by the Class's place in the Schema, then as the core lists them
  entries.sort(
    (a, b) =>
      rank(order, a.node.class.name) - rank(order, b.node.class.name) ||
      a.node.class.name.localeCompare(b.node.class.name),
  )
  const constants = entries.map(({ slug, node }) => constantOf(bundle, slug, node))
  const byId = new Map(constants.map((constant) => [constant.id, constant]))
  const bySlug = new Map(constants.map((constant) => [constant.slug, constant]))
  const links = (ir.core?.edges ?? []).map((edge, index): ConstantLink => {
    const relation = resolveClass(bundle, edge.class)
    return {
      id: `constant-link.${index}`,
      index,
      relation: edge.class,
      relationTarget: classTarget(edge.class, ir.domain),
      name: edge.class.name,
      from: endOf(edge.source, bySlug, ir.domain),
      to: endOf(edge.target, bySlug, ir.domain),
      values: propertyLines(
        edge.properties,
        relation
          ? { standing: valueStanding(bundle, edge.class), schema: valueSchema(bundle, edge.class) }
          : {},
      ),
    }
  })
  const read = { constants, byId, links }
  known.set(bundle, read)
  return read
}

/** The constants of one Class, by its selection id. */
export function constantsOfClass(bundle: StudioSchemaBundle, target: string): Constant[] {
  return constantsOf(bundle).constants.filter((constant) => constant.classTarget === target)
}

/** An Edge the Domain ships, read from one of its constants: which way it leads, and its other end. */
export interface ConstantLinkOf {
  link: ConstantLink
  outgoing: boolean
  other: ConstantEnd
}

/** The Edges the Domain ships that join a constant, each with the end across from it. */
export function linksOfConstant(bundle: StudioSchemaBundle, id: string): ConstantLinkOf[] {
  return constantsOf(bundle).links.flatMap((link): ConstantLinkOf[] => {
    const from = link.from.kind === 'constant' && link.from.id === id
    const to = link.to.kind === 'constant' && link.to.id === id
    if (from) return [{ link, outgoing: true, other: link.to }]
    if (to) return [{ link, outgoing: false, other: link.from }]
    return []
  })
}

/**
 * The constants an instance holds among Nodes read from it, as a dataset's references name them
 * (`<origin>:core.<slug>` → the Node's id). An instance gives its Nodes ids of its own, so a
 * constant is known by its Class and every value it ships: only where exactly one Node read
 * holds them all, and that Node holds no other constant's. A constant that ships no value is
 * never known.
 */
export function constantReferences(
  bundle: StudioSchemaBundle,
  nodes: readonly { path: string; className: string; data: Readonly<Record<string, unknown>> }[],
): Record<string, string> {
  const ir = bundle.ir
  if (!ir) return {}
  const found = new Map<string, string[]>()
  for (const constant of constantsOf(bundle).constants) {
    const shipped = Object.entries(ir.core.nodes[constant.slug]?.properties ?? {})
    if (shipped.length === 0) continue
    const written = new Set([constant.classRef.name, classRefKey(constant.classRef)])
    const holding = nodes.filter(
      (node) =>
        written.has(node.className) &&
        shipped.every(([key, value]) => sameValue(valueAt(node.data, key), value)),
    )
    if (holding.length !== 1) continue
    const path = holding[0]!.path
    found.set(path, [...(found.get(path) ?? []), constant.slug])
  }
  const references: Record<string, string> = {}
  for (const [path, slugs] of found)
    if (slugs.length === 1) references[`${ir.domain}:core.${slugs[0]}`] = path
  return references
}

/** A Node's value under a property's Key, or under its bare name where it is written so. */
function valueAt(data: Readonly<Record<string, unknown>>, key: string): unknown {
  if (key in data) return data[key]
  const at = key.lastIndexOf('.property.')
  return at === -1 ? undefined : data[key.slice(at + '.property.'.length)]
}

/** Two JSON values alike, whatever order their objects write their keys in. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = Object.entries(a)
  const right = b as Record<string, unknown>
  return (
    left.length === Object.keys(right).length &&
    left.every(([key, value]) => sameValue(value, right[key]))
  )
}

const rank = (order: readonly string[], name: string) => {
  const at = order.indexOf(name)
  return at === -1 ? order.length : at
}

const classTarget = (ref: IrClassRef, domain: string) =>
  ref.origin === domain ? `class.${ref.name}` : `class.${classRefKey(ref)}`

function constantOf(bundle: StudioSchemaBundle, slug: string, node: IrCoreNode): Constant {
  const ir = bundle.ir!
  const reading = resolveClass(bundle, node.class)
    ? { standing: valueStanding(bundle, node.class), schema: valueSchema(bundle, node.class) }
    : {}
  const values = propertyLines(node.properties, reading)
  const entries = dataEntries(node.properties)
  const named = NAMING.map(
    (name) =>
      entries.find((entry) => entry.label === name && typeof entry.value === 'string')?.value,
  ).find((value): value is string => typeof value === 'string' && value.trim() !== '')
  const description = entries.find((entry) => entry.label === DESCRIBING)?.value
  const naming = new Set<string>([...NAMING, DESCRIBING])
  return {
    slug,
    id: constantId(slug),
    classRef: node.class,
    classTarget: classTarget(node.class, ir.domain),
    label: named ?? slug,
    ...(typeof description === 'string' && description.trim() !== '' ? { description } : {}),
    values,
    key: values
      .filter((line) => line.depth === 0 && line.value !== '' && !naming.has(line.label))
      .slice(0, KEY_VALUES),
  }
}

function endOf(
  endpoint: IrCoreEndpoint,
  bySlug: ReadonlyMap<string, Constant>,
  domain: string,
): ConstantEnd {
  if (endpoint.kind === 'domain') return { kind: 'other', label: domainName(domain) }
  if (endpoint.kind === 'method')
    return {
      kind: 'other',
      label: `${endpoint.owner.name}.${endpoint.name}`,
      ...(endpoint.owner.origin === domain
        ? { target: `function.${endpoint.owner.name}.${endpoint.name}` }
        : {}),
    }
  const own = endpoint.origin === domain
  if (endpoint.kind === 'core') {
    const constant = own ? bySlug.get(endpoint.name) : undefined
    return constant
      ? { kind: 'constant', id: constant.id }
      : { kind: 'other', label: endpoint.name }
  }
  const target =
    endpoint.kind === 'class'
      ? classTarget({ origin: endpoint.origin, kind: 'class', name: endpoint.name }, domain)
      : own
        ? `${endpoint.kind}.${endpoint.name}`
        : undefined
  return { kind: 'other', label: endpoint.name, ...(target ? { target } : {}) }
}
