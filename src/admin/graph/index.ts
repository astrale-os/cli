import type { GraphApi } from '@astrale-os/sdk/client'
import type { Node } from '@astrale-os/sdk/graph/node'
import type { QueryDocument } from '@astrale-os/sdk/query'

export type AdminGraphQueryApi = Pick<GraphApi, 'query'>

/** A Query v7 list; the reads below refuse one that does not answer Nodes with their values. */
export type NodeListDocument = Extract<QueryDocument, { readonly list: unknown }>

export interface NodePage {
  readonly nodes: readonly Node[]
  readonly next?: string
}

interface ReadAllNodesOptions {
  readonly label: string
  readonly maximum: number
  readonly maximumPages: number
}

/** Read one page of a Node list: each item with the values its answer's table holds. */
export async function readNodePage(
  graph: AdminGraphQueryApi,
  document: NodeListDocument,
  page: { readonly size: number; readonly after?: string },
  label: string,
): Promise<NodePage> {
  const { list, facts } = await graph.query(document, {
    paging: {
      sizes: [{ at: [], size: page.size }],
      ...(page.after === undefined ? {} : { after: page.after }),
    },
  })
  const values = new Map(facts.map((entry) => [entry.fact, entry.values]))
  const nodes = list.items.map((item): Node => {
    const props = values.get(item.fact)
    if (typeof item.fact !== 'string' || item.class === undefined || props === undefined) {
      throw new TypeError(`${label} omitted requested Node values.`)
    }
    return { id: item.fact, class: item.class, props }
  })
  return { nodes, ...(list.complete ? {} : { next: list.cursor }) }
}

/** Collect one explicitly bounded Node list without hiding cursors. */
export async function readAllNodes(
  graph: AdminGraphQueryApi,
  document: NodeListDocument,
  options: ReadAllNodesOptions,
): Promise<readonly Node[]> {
  const nodes: Node[] = []
  const ids = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  let pages = 0
  const pageSize = Math.min(options.maximum, 256)
  do {
    pages += 1
    if (pages > options.maximumPages) {
      throw new TypeError(`${options.label} exceeded its page bound.`)
    }
    const page = await readNodePage(
      graph,
      document,
      { size: pageSize, ...(cursor === undefined ? {} : { after: cursor }) },
      options.label,
    )
    for (const node of page.nodes) {
      if (ids.has(String(node.id))) throw new TypeError(`${options.label} repeated a Node.`)
      ids.add(String(node.id))
      nodes.push(node)
    }
    if (nodes.length > options.maximum) {
      throw new TypeError(`${options.label} exceeded its Node bound.`)
    }
    cursor = page.next
    if (cursor !== undefined && cursors.has(cursor)) {
      throw new TypeError(`${options.label} repeated a cursor.`)
    }
    if (cursor !== undefined) cursors.add(cursor)
  } while (cursor !== undefined)
  return Object.freeze(nodes)
}
