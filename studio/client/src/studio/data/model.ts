/**
 * A graph of a Domain's data as the Data level reads it: its Classes, each with the Nodes of it in
 * graph order; its Nodes, each with its properties as a reader reads them; its Edges, by their
 * place in the graph; and the ends an Edge names that the graph does not hold (the Domain itself,
 * written `/:<origin>`, or a path outside it). Pure: nothing here draws or decides.
 */

import type {
  JsonSchema,
  StudioCoreEdge,
  StudioCoreNode,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

import { isJsonRecord } from '@shared/json'
import { type FileRef, fileRefOf, isFileSchema } from '@shared/schema/file-value'
import { parseClassRefKey } from '@shared/schema/identity'

import { fileWords } from '@/lib/file-words'

import { originShort } from '../project/words'
import { constantOfPath } from '../schema/constant-ids'
import { resolveClass } from '../schema/inheritance'
import { moduleHues, moduleOfMember } from '../schema/modules'
import { valueSchema, valueStanding } from '../schema/property-order'
import { coreEdgeId, dataEntries, displayName, lastSeg, nodeAnchor } from './names'

/** What the Data level reads: Nodes and Edges of a Domain, as an instance answered a Query. */
export interface DataGraph {
  /** equal ids, equal graphs */
  readonly id: string
  /** the Domain whose Schema reads it */
  readonly origin: string
  /** Canonical Schema reference key → the Node it is: the Domain's constants among the Nodes */
  readonly references: Readonly<Record<string, string>>
  readonly nodes: readonly StudioCoreNode[]
  readonly edges: readonly StudioCoreEdge[]
}

/** The module of what a Schema declares at its root: its Classes belong to no module, and wear no hue. */
const ROOT_MODULE = 'root'

export interface DataClass {
  /** The Class's selection id, as the Schema level names it: `class.X` at home, `class.<key>` elsewhere. */
  readonly target: string
  /** Its Kernel Key, `<origin>:class.<name>`. */
  readonly key: string
  readonly name: string
  readonly origin: string
  /** Declared by the graph's own Domain. */
  readonly local: boolean
  /** The Class as the graph writes it: the local name, or the exact imported Key. */
  readonly written: string
  /** Its Nodes' paths, in graph order. */
  readonly nodes: readonly string[]
  /** The hue its module wears at the Schema level; none for the root module and other Domains. */
  readonly hue?: number
  /** The Class's own icon, when it declares one. */
  readonly icon?: string
}

/** One property as a reader reads it: its short name when that is unambiguous, its value in words. */
export interface PropertyLine {
  /** the exact key the graph writes, then the path into a nested value (`key/format`) */
  readonly key: string
  readonly label: string
  readonly value: string
  /** a part of a nested value: indented under the property it belongs to */
  readonly depth: number
  /** the file it holds, where its Schema says it is one: one value, never read part by part */
  readonly file?: FileRef
}

export interface DataNode {
  readonly path: string
  /** its scene id and comment anchor: `core.node.<path>`, as Tests named it */
  readonly id: string
  readonly classTarget: string
  readonly label: string
  readonly properties: readonly PropertyLine[]
  /**
   * The constant it is: a Node its Domain ships with its Schema, as the graph's references name
   * it (`<origin>:core.<slug>`); its selection id when it is the Domain's own.
   */
  readonly constant?: { readonly origin: string; readonly slug: string; readonly id?: string }
}

export interface DataEdge {
  /** its place in the graph: two Edges may join the same two Nodes */
  readonly index: number
  /** `core.edge.<index>` */
  readonly id: string
  /** the relationship as the graph writes it */
  readonly name: string
  /** the relationship's selection id: `class.<name>` at home, `class.<key>` elsewhere */
  readonly relationTarget: string
  readonly from: string
  readonly to: string
  readonly properties: readonly PropertyLine[]
}

/** An end an Edge names that the graph holds no Node for. */
interface OutsideEnd {
  readonly path: string
  /** `outside.<path>` */
  readonly id: string
  /** the Domain the graph belongs to (`/:<origin>`), or a path the graph does not hold */
  readonly kind: 'domain' | 'external'
  readonly label: string
}

export interface DataModel {
  readonly graph: DataGraph
  readonly origin: string
  /** Its Classes: the Domain's own by name, then other Domains' by Domain and name. */
  readonly classes: readonly DataClass[]
  readonly nodes: ReadonlyMap<string, DataNode>
  /** Nodes in graph order. */
  readonly order: readonly DataNode[]
  readonly edges: readonly DataEdge[]
  /** An Edge by its place in the graph as written (`DataEdge.index`). */
  readonly edgeAt: ReadonlyMap<number, DataEdge>
  readonly outgoing: ReadonlyMap<string, readonly DataEdge[]>
  readonly incoming: ReadonlyMap<string, readonly DataEdge[]>
  readonly outside: ReadonlyMap<string, OutsideEnd>
  readonly classOf: ReadonlyMap<string, DataClass>
  readonly classByTarget: ReadonlyMap<string, DataClass>
}

export const nodeId = nodeAnchor
export const edgeId = coreEdgeId
export const outsideId = (path: string) => `outside.${path}`

/** The path a Node's scene id names, if it names one. */
export function pathOfNodeId(id: string): string | undefined {
  return id.startsWith('core.node.') ? id.slice('core.node.'.length) : undefined
}

/** The index an Edge's scene id names, if it names one. */
export function indexOfEdgeId(id: string): number | undefined {
  const match = /^core\.edge\.(\d+)$/.exec(id)
  return match ? Number(match[1]) : undefined
}

/** A value in words: text as it is, nothing as a dash, a list joined; an object is read part by part. */
function words(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value === '' ? '""' : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value))
    return value.length === 0
      ? 'none'
      : value.map((each) => (isJsonRecord(each) ? JSON.stringify(each) : words(each))).join(', ')
  return JSON.stringify(value)
}

/** How deep a nested value is read part by part before the rest is written as JSON. */
const NESTED_DEPTH = 2

/** How a Class's Schema reads the values its Nodes or Edges hold, by the key each is written under. */
interface ValueReading {
  /** where each stands among its Class's (`valueStanding`) */
  readonly standing?: (key: string) => number
  /** the value schema of the Property it is of (`valueSchema`) */
  readonly schema?: (key: string) => JsonSchema | undefined
}

/**
 * Properties in reading order, each nested object read part by part, `NESTED_DEPTH` deep. With a
 * `reading` of their Class's Schema, they follow where it puts each value, by name within one
 * standing, and a file it declares reads as one; without, they stay as the graph serves them.
 */
export function propertyLines(
  data: Readonly<Record<string, unknown>> | undefined,
  reading: ValueReading = {},
): PropertyLine[] {
  const lines: PropertyLine[] = []
  const nested = (key: string, value: Record<string, unknown>, depth: number) => {
    for (const [name, part] of Object.entries(value)) {
      const at = `${key}/${name}`
      if (isJsonRecord(part) && depth < NESTED_DEPTH && Object.keys(part).length > 0) {
        lines.push({ key: at, label: name, value: '', depth })
        nested(at, part, depth + 1)
      } else lines.push({ key: at, label: name, value: words(part), depth })
    }
  }
  const { standing, schema } = reading
  const entries = dataEntries({ ...data })
  if (standing)
    entries.sort((a, b) => standing(a.key) - standing(b.key) || a.label.localeCompare(b.label))
  for (const entry of entries) {
    const file = isFileSchema(schema?.(entry.key)) ? fileRefOf(entry.value) : undefined
    if (file !== undefined)
      lines.push({ key: entry.key, label: entry.label, value: fileWords(file), depth: 0, file })
    else if (isJsonRecord(entry.value) && Object.keys(entry.value).length > 0) {
      lines.push({ key: entry.key, label: entry.label, value: '', depth: 0 })
      nested(entry.key, entry.value, 1)
    } else lines.push({ key: entry.key, label: entry.label, value: words(entry.value), depth: 0 })
  }
  return lines
}

/** The Class a graph writes, as its Key: a bare name is the graph's own Domain's. */
function classKeyOf(
  written: string,
  origin: string,
): { key: string; name: string; origin: string } {
  const ref = parseClassRefKey(written)
  if (ref) return { key: written, name: ref.name, origin: ref.origin }
  return { key: `${origin}:class.${written}`, name: written, origin }
}

const known = new WeakMap<DataGraph, WeakMap<object, DataModel>>()
const NO_BUNDLE = {}

/** The graph's model, made once per graph and bundle reply. */
export function dataModel(graph: DataGraph, bundle?: StudioSchemaBundle): DataModel {
  let byBundle = known.get(graph)
  if (!byBundle) known.set(graph, (byBundle = new WeakMap()))
  const key = bundle ?? NO_BUNDLE
  let model = byBundle.get(key)
  if (!model) byBundle.set(key, (model = build(graph, bundle)))
  return model
}

function build(graph: DataGraph, bundle: StudioSchemaBundle | undefined): DataModel {
  const origin = graph.origin
  const hues = bundle?.ir ? moduleHues(bundle) : new Map<string, number>()

  // the Nodes the graph names as constants its Domain, or one it depends on, ships
  const constants = new Map<string, NonNullable<DataNode['constant']>>()
  for (const [path, node] of Object.entries(graph.references)) {
    const constant = constantOfPath(path, origin)
    if (constant) constants.set(node, constant)
  }

  const readings = new Map<string, ValueReading>()
  /** How the Schema reads each value of a Class; nothing when the Schema is not read. */
  const readingOf = (ref: { key: string; name: string; origin: string }): ValueReading => {
    if (!bundle?.ir) return {}
    let reading = readings.get(ref.key)
    if (!reading) {
      const cls = { origin: ref.origin, kind: 'class' as const, name: ref.name }
      reading = { standing: valueStanding(bundle, cls), schema: valueSchema(bundle, cls) }
      readings.set(ref.key, reading)
    }
    return reading
  }

  const classes = new Map<string, DataClass & { nodes: string[] }>()
  const classOf = new Map<string, DataClass>()
  const nodes = new Map<string, DataNode>()
  const order: DataNode[] = []
  for (const node of graph.nodes) {
    const ref = classKeyOf(node.className, origin)
    let cls = classes.get(ref.key)
    if (!cls) {
      const local = ref.origin === origin
      const module = local && bundle?.ir ? moduleOfMember(bundle, 'class', ref.name) : undefined
      const hue = module !== undefined && module !== ROOT_MODULE ? hues.get(module) : undefined
      const icon = bundle?.ir
        ? resolveClass(bundle, { origin: ref.origin, kind: 'class', name: ref.name })?.icon
        : undefined
      cls = {
        target: local ? `class.${ref.name}` : `class.${ref.key}`,
        key: ref.key,
        name: ref.name,
        origin: ref.origin,
        local,
        written: node.className,
        nodes: [],
        ...(hue === undefined ? {} : { hue }),
        ...(icon ? { icon } : {}),
      }
      classes.set(ref.key, cls)
    }
    cls.nodes.push(node.path)
    classOf.set(node.path, cls)
    const model: DataNode = {
      path: node.path,
      id: nodeId(node.path),
      classTarget: cls.target,
      label: displayName(node),
      properties: propertyLines(node.data, readingOf(ref)),
      ...(constants.has(node.path) ? { constant: constants.get(node.path)! } : {}),
    }
    if (!nodes.has(node.path)) {
      nodes.set(node.path, model)
      order.push(model)
    }
  }

  const outgoing = new Map<string, DataEdge[]>()
  const incoming = new Map<string, DataEdge[]>()
  const outside = new Map<string, OutsideEnd>()
  const domainPath = `/:${origin}`
  const edges = graph.edges.map((edge, index): DataEdge => {
    const ref = classKeyOf(edge.edgeName, origin)
    const model: DataEdge = {
      index,
      id: edgeId(index),
      name: edge.edgeName,
      relationTarget: ref.origin === origin ? `class.${ref.name}` : `class.${ref.key}`,
      from: edge.from,
      to: edge.to,
      properties: propertyLines(edge.data, readingOf(ref)),
    }
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), model])
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), model])
    for (const path of [edge.from, edge.to]) {
      if (nodes.has(path) || outside.has(path)) continue
      outside.set(path, {
        path,
        id: outsideId(path),
        kind: path === domainPath ? 'domain' : 'external',
        label: path === domainPath ? originShort(origin) : lastSeg(path),
      })
    }
    return model
  })

  const sorted = [...classes.values()].sort(
    (left, right) =>
      Number(right.local) - Number(left.local) ||
      left.origin.localeCompare(right.origin) ||
      left.name.localeCompare(right.name),
  )
  return {
    graph,
    origin,
    classes: sorted,
    nodes,
    order,
    edges,
    edgeAt: new Map(edges.map((edge) => [edge.index, edge])),
    outgoing,
    incoming,
    outside,
    classOf,
    classByTarget: new Map(sorted.map((cls) => [cls.target, cls])),
  }
}

/** A Class's region label: its name, and the Domain it comes from when that is another. */
export function classLabel(cls: Pick<DataClass, 'name' | 'origin' | 'local'>): string {
  return cls.local ? cls.name : `${cls.name} · ${originShort(cls.origin)}`
}

/** A Node or outside end as the level names it. */
export function endLabel(model: DataModel, path: string): string {
  return model.nodes.get(path)?.label ?? model.outside.get(path)?.label ?? lastSeg(path)
}
