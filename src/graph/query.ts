import type { ClassRef } from '@astrale-os/sdk/graph/class'
import type {
  NodeQueryBuilder,
  QueryDocument,
  QueryAST as QueryASTValue,
  QueryDirection,
  QueryNodeInput,
} from '@astrale-os/sdk/query'

import { isQueryInputInvalid } from '@astrale-os/sdk/client'
import { ClassKey } from '@astrale-os/sdk/graph/class'
import { Path } from '@astrale-os/sdk/graph/path'
import { Query, QueryAST } from '@astrale-os/sdk/query'

export interface QueryCommandInput {
  readonly search?: string
  readonly sources: readonly string[]
  /** One Class Path, or several (a repeated --class). */
  readonly class?: string | readonly string[]
  readonly ast?: unknown
  readonly edge?: string
  readonly direction?: QueryDirection
  /** A v7 condition (it has `op`), or `{ "<whole Property key>": value | [values] }`. */
  readonly where?: unknown
  readonly count?: boolean
  /** A whole Property key, ascending unless it ends with `:desc`. */
  readonly sort?: string
  readonly limit?: string
  readonly cursor?: string
}

interface PreparedQuery {
  readonly ast: QueryASTValue
  readonly page: Readonly<{ readonly size: number; readonly after?: string }>
}

interface PreparedDocument {
  readonly document: QueryDocument
  readonly paging: {
    readonly sizes?: readonly { readonly at: readonly string[]; readonly size: number }[]
    readonly after?: string
  }
  /** The CLI wrote the document from its options: its answer is shown in the graph form. */
  readonly authored: boolean
}

const DEFAULT_LIMIT = 100
/** The Branch of an authored list holding the Nodes `--edge` reaches from each selected Node. */
export const LINKED_BRANCH = 'linked'
/** How far `--count` counts before it answers `more: true`. */
const COUNT_UP_TO = 10_000

/** Said on stderr when a Query V6 document is read. */
export const QUERY_V6_DEPRECATED =
  'Query v6 is deprecated: pass an astrale.query/7 document, or use sources, --class, --search, --where, --edge and --count.'

const NAMED = 'kernel.astrale.ai:class.Named'
const DESCRIPTABLE = 'kernel.astrale.ai:class.Descriptable'
const NAME = `${NAMED}.property.name`
const DESCRIPTION = `${DESCRIPTABLE}.property.description`

/**
 * Every query is Query v7, except a Query V6 document given to --ast or --file (deprecated):
 * a v7 document is admitted as is (the Kernel's decoder judges it); sources, --class, --search,
 * --where, --edge and --count author one. Returns undefined for a V6 document only.
 */
export function prepareQueryDocument(input: QueryCommandInput): PreparedDocument | undefined {
  const ast = input.ast
  if (ast !== undefined) {
    const v7 =
      ast !== null && typeof ast === 'object' && 'query' in ast && ast.query === 'astrale.query/7'
    if (
      input.sources.length > 0 ||
      input.class !== undefined ||
      input.edge !== undefined ||
      input.direction !== undefined ||
      input.search !== undefined ||
      input.where !== undefined ||
      input.count === true ||
      input.sort !== undefined
    ) {
      throw new TypeError(
        v7
          ? 'Use a v7 document alone, or sources, --class, --search, --where, --edge, --count and --sort.'
          : '--ast/--file cannot be combined with sources, --class, --search, --where, --edge, --direction, --count or --sort',
      )
    }
    if (!v7) return undefined
    const document = ast as QueryDocument
    if (!('list' in document) && (input.limit !== undefined || input.cursor !== undefined))
      throw new TypeError('--limit and --cursor require a list')
    return {
      document,
      paging: paging(input, 'list' in document && input.limit !== undefined ? [[]] : []),
      authored: false,
    }
  }
  const document = authoredDocument(input)
  if (!('list' in document)) {
    if (input.limit !== undefined || input.cursor !== undefined)
      throw new TypeError('--limit and --cursor require a list, not --count')
    return { document, paging: {}, authored: true }
  }
  return {
    document,
    // A counted Branch has no page.
    paging: paging(
      input,
      input.edge === undefined || input.count === true ? [[]] : [[], [LINKED_BRANCH]],
    ),
    authored: true,
  }
}

function paging(
  input: QueryCommandInput,
  at: readonly (readonly string[])[],
): PreparedDocument['paging'] {
  if (input.cursor === '') throw new TypeError('--cursor must contain a continuation')
  const size = positiveInteger(input.limit, '--limit', DEFAULT_LIMIT)
  return {
    ...(at.length > 0 && { sizes: at.map((branch) => ({ at: branch, size })) }),
    ...(input.cursor && { after: input.cursor }),
  }
}

function authoredDocument(input: QueryCommandInput): QueryDocument {
  if (input.sources.length === 0 && classesOf(input).length === 0 && input.search === undefined) {
    throw new TypeError('query requires a Path source, --class, --search, or a query document')
  }
  if (input.direction !== undefined && input.edge === undefined) {
    throw new TypeError('--direction requires --edge')
  }
  if (input.count === true && input.sort !== undefined) {
    throw new TypeError('--sort orders a list of Nodes, not --count')
  }
  const nodes: (string | { readonly id: string } | { readonly path: string })[] = [
    ...input.sources.map(sourceTerm),
    ...classesOf(input).map((name) => ClassKey.of(classReference(name, '--class'))),
  ]
  const searched = input.search !== undefined
  if (nodes.length === 0) nodes.push(NAMED, DESCRIPTABLE)
  const conditions = [
    ...(input.where === undefined ? [] : [whereCondition(input.where)]),
    ...(searched ? [{ op: 'search', properties: [NAME, DESCRIPTION], text: input.search }] : []),
  ]
  const where =
    conditions.length === 0
      ? {}
      : { where: conditions.length === 1 ? conditions[0] : { op: 'and', operands: conditions } }
  if (input.count === true && input.edge === undefined) {
    return { query: 'astrale.query/7', count: { nodes, ...where }, upTo: COUNT_UP_TO } as never
  }
  return {
    query: 'astrale.query/7',
    list: {
      nodes,
      ...where,
      ...(input.sort !== undefined
        ? { orderBy: [orderKey(input.sort)] }
        : searched
          ? { orderBy: [{ property: NAME, relevance: input.search, missing: 'last' }] }
          : {}),
      select: 'value',
      ...(input.edge === undefined
        ? {}
        : {
            with: [
              {
                name: LINKED_BRANCH,
                via: [ClassKey.of(classReference(input.edge, '--edge'))],
                direction: input.direction ?? 'outgoing',
                ...(input.count === true
                  ? { mode: 'count', upTo: COUNT_UP_TO }
                  : { mode: 'optional', select: 'value', selectEdge: 'value' }),
              },
            ],
          }),
    },
  } as never
}

/** The Class Paths of an input, none, one or several. */
export function classesOf(input: Pick<QueryCommandInput, 'class'>): readonly string[] {
  if (input.class === undefined) return []
  return typeof input.class === 'string' ? [input.class] : input.class
}

/** `--count` of several Classes counts each one: the input of each, or undefined for one count. */
export function countInputs(
  input: QueryCommandInput,
): readonly (QueryCommandInput & { readonly class: string })[] | undefined {
  const classes = classesOf(input)
  if (input.count !== true || input.edge !== undefined || classes.length < 2) return undefined
  if (input.sources.length > 0) {
    throw new TypeError('--count of several --class counts each one: it takes no source')
  }
  return [...new Set(classes)].map((name) => ({ ...input, class: name }))
}

/** `<whole Property key>`, with `:asc` (default) or `:desc`. Nodes without a value come last. */
function orderKey(sort: string): unknown {
  const [, property = '', direction = 'asc'] = /^(.*?)(?::(asc|desc))?$/u.exec(sort) ?? []
  if (!property.includes('.property.')) {
    throw new TypeError(
      `--sort names a Property by its whole key, e.g. kernel.astrale.ai:class.Timestamped.property.createdAt:desc, not ${sort}`,
    )
  }
  return { property, direction, missing: 'last' }
}

/** `@id` reads one Node by id, a Class Path its Nodes; any other Path is resolved by the Kernel. */
function sourceTerm(source: string): string | { readonly id: string } | { readonly path: string } {
  const path = Path.parse(source)
  if (path.ast.anchor.kind === 'id' && path.ast.steps.length === 0)
    return { id: path.ast.anchor.id }
  const step = path.ast.steps[0]
  if (
    path.ast.anchor.kind === 'domain' &&
    path.ast.steps.length === 1 &&
    step?.kind === 'projection' &&
    step.projection.kind === 'class'
  ) {
    return ClassKey.of(classReference(source, 'source'))
  }
  return { path: source }
}

/** `--where` is a v7 condition (it has `op`), or each whole Property key equal to its value, or one of an array's. */
function whereCondition(where: unknown): unknown {
  if (where === null || typeof where !== 'object' || Array.isArray(where)) {
    throw new TypeError('--where must be a JSON object')
  }
  if (typeof (where as { op?: unknown }).op === 'string') return where
  const atoms = Object.entries(where).map(([property, value]) => {
    if (!property.includes('.property.')) {
      throw new TypeError(
        `--where names a Property by its whole key, e.g. issues.astrale.ai:class.Issue.property.reference, not ${property}`,
      )
    }
    return Array.isArray(value)
      ? { op: 'in', property, values: value }
      : { op: 'eq', property, value }
  })
  if (atoms.length === 0) throw new TypeError('--where names no Property')
  return atoms.length === 1 ? atoms[0] : { op: 'and', operands: atoms }
}

/** A class with no Named Nodes has no name order (a search scoped by --class or sources). Its cursors are sealed to the unordered document. */
export async function readQueryDocument<Result>(
  document: QueryDocument,
  input: Pick<QueryCommandInput, 'search' | 'sort' | 'cursor'>,
  read: (document: QueryDocument) => Promise<Result>,
): Promise<Result> {
  if (input.search === undefined || input.sort !== undefined || !('list' in document))
    return read(document)
  try {
    return await read(document)
  } catch (error) {
    if (!isQueryInputInvalid(error)) throw error
    const details = error.reason.details
    if (details.phase !== 'plan') throw error
    const missingName =
      details.issue === 'QUERY_PROPERTY_FAMILY' &&
      details.path === '/document/list/orderBy/0/property'
    const otherCursor = input.cursor !== undefined && details.issue === 'QUERY_CURSOR_INVALID'
    if (!missingName && !otherCursor) throw error
    const { orderBy: _nameOrder, ...list } = document.list
    return read({ ...document, list })
  }
}

/**
 * Admit canonical Query V6 or author the intentionally small Path/Class/one-edge subset.
 * @deprecated Query V6 is deprecated: the command reads only a V6 document given to --ast or
 * --file through it, with QUERY_V6_DEPRECATED on stderr; everything else is Query v7.
 */
export function prepareQuery(input: QueryCommandInput): PreparedQuery {
  const limit = positiveInteger(input.limit, '--limit', DEFAULT_LIMIT)
  if (input.ast !== undefined) {
    if (
      input.sources.length > 0 ||
      input.class !== undefined ||
      input.edge !== undefined ||
      input.direction !== undefined
    ) {
      throw new TypeError(
        '--ast/--file cannot be combined with sources, --class, --edge, or --direction',
      )
    }
    return withPage(QueryAST.decode(input.ast), limit, input.cursor)
  }

  const classes = classesOf(input)
  if (input.sources.length === 0 && classes.length === 0) {
    throw new TypeError('query requires a Path source, --class, or a canonical Query V6 document')
  }
  if (input.direction !== undefined && input.edge === undefined) {
    throw new TypeError('--direction requires --edge')
  }

  const paths = input.sources.map((source) => Path.parse(source))
  const nodes = [...paths, ...classes.map((name) => classReference(name, '--class'))]
  const query: NodeQueryBuilder<unknown> = Query.from({
    nodes: nodes as [QueryNodeInput, ...QueryNodeInput[]],
  })
  const ast =
    input.edge === undefined
      ? query.select({ kind: 'graph', binding: query.node })
      : expanded(query, input.edge, input.direction)
  return withPage(ast, limit, input.cursor)
}

function expanded(
  query: NodeQueryBuilder<unknown>,
  edge: string,
  direction: QueryDirection | undefined,
): QueryASTValue {
  const result = query.expand({
    via: [classReference(edge, '--edge')],
    direction: direction ?? 'outgoing',
  })
  return result.select({ kind: 'graph', binding: result.node })
}

function positiveInteger(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined) return fallback
  if (!/^\d+$/.test(raw)) throw new TypeError(`${name} must be a positive integer`)
  const value = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`)
  }
  return value
}

function withPage(ast: QueryASTValue, size: number, cursor: string | undefined): PreparedQuery {
  return Object.freeze({
    ast,
    page: Object.freeze({ size, ...(cursor === undefined ? {} : { after: cursor }) }),
  })
}

/** Admit one canonical Domain-rooted Class Path into its DSL coordinate. */
function classReference(input: string, label: string): ClassRef {
  const path = Path.parse(input)
  const step = path.ast.steps[0]
  if (
    path.ast.anchor.kind !== 'domain' ||
    path.ast.steps.length !== 1 ||
    step?.kind !== 'projection' ||
    step.projection.kind !== 'class'
  ) {
    throw new TypeError(`${label} must be one canonical Class Path`)
  }
  return ClassKey.ref(
    ClassKey.of({
      origin: path.ast.anchor.origin,
      kind: 'class',
      name: step.projection.name,
    }),
  )
}
/**
 * A Query v7 answer, as the Kernel sends it: a tree of references (`list`, each item's Branches)
 * and one table of the facts it renders as values (`facts`); a `count` answers `{ count, more }`.
 */
interface ListAnswer {
  readonly list: Page
  readonly facts?: readonly Fact[]
}

interface Page {
  readonly items: readonly Item[]
  readonly complete: boolean
  readonly cursor?: string
}

interface Item {
  readonly fact: string
  readonly class?: string
  readonly edge?: EdgeIdentity
  readonly branches?: Readonly<Record<string, Page | Count>>
}

interface Count {
  readonly count: number
  readonly more: boolean
}

interface EdgeIdentity {
  readonly class: string
  readonly source: string
  readonly target: string
}

interface Fact {
  readonly fact: string | EdgeIdentity
  readonly values?: Readonly<Record<string, unknown>>
  readonly withheld?: readonly string[]
}

interface GraphNode {
  readonly id: string
  readonly class?: string
  readonly props?: Readonly<Record<string, unknown>>
  readonly withheld?: readonly string[]
}

interface GraphEdge {
  readonly class: string
  readonly source: string
  readonly target: string
  readonly props?: Readonly<Record<string, unknown>>
}

/**
 * The answer of a Query v7 document the CLI authored, in the graph form V6 shortcuts answered: the selected
 * Nodes first, in their order, then the Nodes `--edge` reached, each with its `props`; the Edges
 * followed; `page.next` to continue the list and, for a selected Node with more linked Nodes
 * than its page holds, `page.linked[<id>]` (a `--cursor`) to continue that Node's list.
 * A page read with such a cursor lists the linked Nodes at its root, each with the Edge followed.
 */
export function graphOfAnswer(answer: unknown): unknown {
  if (!isListAnswer(answer)) return answer
  const facts = new Map<string, Fact>()
  for (const fact of answer.facts ?? []) facts.set(factKey(fact.fact), fact)
  const nodes = new Map<string, GraphNode>()
  const edges: GraphEdge[] = []
  const linked: Record<string, string> = {}
  const visit = (item: Item): void => {
    if (!nodes.has(item.fact)) nodes.set(item.fact, node(item, facts.get(item.fact)))
  }
  const reach = (item: Item): void => {
    visit(item)
    if (item.edge !== undefined) edges.push(edge(item.edge, facts.get(factKey(item.edge))))
  }
  for (const item of answer.list.items) reach(item)
  for (const item of answer.list.items) {
    const branch = item.branches?.[LINKED_BRANCH]
    if (branch === undefined || !('items' in branch)) continue
    for (const reached of branch.items) reach(reached)
    if (!branch.complete && branch.cursor !== undefined) linked[item.fact] = branch.cursor
  }
  const next = answer.list.complete ? undefined : answer.list.cursor
  const page = {
    ...(next === undefined ? {} : { next }),
    ...(Object.keys(linked).length === 0 ? {} : { linked }),
  }
  return {
    kind: 'graph',
    graph: { nodes: [...nodes.values()], edges },
    ...(Object.keys(page).length === 0 ? {} : { page }),
  }
}

/**
 * The answer of `--count` with `--edge`: each selected Node by id, Class and name, with how many
 * Nodes the Edge links to it.
 */
export function countsOfAnswer(answer: unknown): unknown {
  if (!isListAnswer(answer)) return answer
  const facts = new Map((answer.facts ?? []).map((fact) => [factKey(fact.fact), fact]))
  return {
    kind: 'count',
    nodes: answer.list.items.map((item) => {
      const name = facts.get(item.fact)?.values?.[NAME]
      const linked = item.branches?.[LINKED_BRANCH] as Count | undefined
      return {
        id: item.fact,
        class: item.class,
        ...(name === undefined ? {} : { name }),
        count: linked?.count ?? 0,
        more: linked?.more ?? false,
      }
    }),
    ...(answer.list.complete || answer.list.cursor === undefined
      ? {}
      : { page: { next: answer.list.cursor } }),
  }
}

function node(item: Item, fact: Fact | undefined): GraphNode {
  return {
    id: item.fact,
    ...(item.class === undefined ? {} : { class: item.class }),
    ...(fact?.values === undefined ? {} : { props: fact.values }),
    ...(fact?.withheld === undefined || fact.withheld.length === 0
      ? {}
      : { withheld: fact.withheld }),
  }
}

function edge(identity: EdgeIdentity, fact: Fact | undefined): GraphEdge {
  const props = fact?.values
  return {
    class: identity.class,
    source: identity.source,
    target: identity.target,
    ...(props === undefined || Object.keys(props).length === 0 ? {} : { props }),
  }
}

function factKey(fact: string | EdgeIdentity): string {
  return typeof fact === 'string' ? fact : JSON.stringify([fact.class, fact.source, fact.target])
}

function isListAnswer(value: unknown): value is ListAnswer {
  if (typeof value !== 'object' || value === null || !('list' in value)) return false
  const list = (value as { list: unknown }).list
  return typeof list === 'object' && list !== null && Array.isArray((list as Page).items)
}
